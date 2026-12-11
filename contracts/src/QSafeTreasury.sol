// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {WotsPlus, WotsSig} from "./lib/WotsPlus.sol";

/// @notice EIP-3009 (USDC-style) signed transfers. tUSD8 on Aevum implements this.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title QSafeTreasury
/// @notice A tUSD8 treasury whose payouts need TWO approvals: the owner's ECDSA EIP-712 signature
///         and a one-time WOTS+ hash-based signature from a leaf of a Merkle key tree whose root is
///         stored here. Anyone who recovers the owner's ECDSA key (for example with a quantum
///         computer) still cannot move funds or loosen the policy without the hash keys.
/// @dev Leaves are consumed strictly in order. The last leaf of each tree is reserved for
///      `rotateRoot`, so a tree can never be used up without a way to install the next one.
///      Actions that only stop payouts or return funds to the owner (pause, revoke, withdraw,
///      tightening the policy) stay ECDSA-only: a stolen key gains nothing from them.
contract QSafeTreasury is EIP712 {
    using SafeERC20 for IERC20;

    struct Payout {
        bytes32 payoutId;
        address payee;
        uint256 amount;
        uint256 nonce;
        uint64 deadline;
    }

    /// @notice Hybrid approval for a policy change or key rotation.
    struct PolicyAuth {
        uint256 nonce;
        uint64 deadline;
        bytes ecdsaSig;
        WotsSig q;
    }

    uint32 public constant LEAF_COUNT = 16;

    bytes32 public constant PAYOUT_TYPEHASH =
        keccak256("Payout(bytes32 payoutId,address payee,uint256 amount,uint256 nonce,uint64 deadline)");
    bytes32 public constant POLICY_TYPEHASH =
        keccak256("Policy(bytes32 action,bytes32 data,uint256 nonce,uint64 deadline)");
    bytes32 public constant SET_PAYEE = keccak256("SET_PAYEE");
    bytes32 public constant SET_LIMITS = keccak256("SET_LIMITS");
    bytes32 public constant ROTATE_ROOT = keccak256("ROTATE_ROOT");

    IERC20 public immutable token;
    address public immutable owner;

    bytes32 public merkleRoot;
    bytes32 public pubSeed;
    uint32 public nextLeaf;
    uint32 public treeCount;
    uint256 public perPayoutCap;
    uint256 public dailyCap;
    uint256 public spentToday;
    uint64 public day;
    uint64 public expiresAt;
    uint256 public nonce;
    bool public paused;
    bool public revoked;

    mapping(address => bool) public allowed;
    mapping(bytes32 => bool) public usedPayout;

    event Deposited(address indexed from, uint256 amount);
    event PayoutExecuted(
        bytes32 indexed payoutId, address indexed payee, uint256 amount, uint32 indexed leafIndex, address submitter
    );
    event LeafUsed(uint32 indexed treeCount, uint32 indexed leafIndex, bytes32 digest);
    event PayeeSet(address indexed payee, bool allowed);
    event LimitsSet(uint256 perPayoutCap, uint256 dailyCap, uint64 expiresAt);
    event RootRotated(uint32 indexed treeCount, bytes32 newRoot, bytes32 newPubSeed);
    event Paused(bool paused);
    event Revoked(uint256 returned);
    event Withdrawn(uint256 amount);

    error NotOwner();
    error IsRevoked();
    error IsPaused();
    error Expired();
    error DeadlinePassed();
    error BadNonce();
    error PayoutUsed();
    error ZeroAmount();
    error PayeeNotAllowed();
    error OverPerPayoutCap();
    error OverDailyCap();
    error WrongLeaf();
    error TreeExhausted();
    error BadEcdsaSignature();
    error BadHashSignature();
    error NeedsHybridApproval();
    error InsufficientBalance();
    error ZeroAddress();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        IERC20 token_,
        address owner_,
        bytes32 merkleRoot_,
        bytes32 pubSeed_,
        uint256 perPayoutCap_,
        uint256 dailyCap_,
        uint64 expiresAt_
    ) EIP712("QSafe Payouts", "1") {
        if (address(token_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        token = token_;
        owner = owner_;
        merkleRoot = merkleRoot_;
        pubSeed = pubSeed_;
        perPayoutCap = perPayoutCap_;
        dailyCap = dailyCap_;
        expiresAt = expiresAt_;
        emit RootRotated(0, merkleRoot_, pubSeed_);
        emit LimitsSet(perPayoutCap_, dailyCap_, expiresAt_);
    }

    // ------------------------------------------------------------------ funding

    /// @notice Pull `amount` tUSD8 from the caller (approve first).
    function deposit(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Deposited(msg.sender, amount);
    }

    /// @notice Gasless deposit: `from` signs an EIP-3009 ReceiveWithAuthorization to this contract.
    function depositWithAuthorization(
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 authNonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        if (amount == 0) revert ZeroAmount();
        IERC3009(address(token)).receiveWithAuthorization(
            from, address(this), amount, validAfter, validBefore, authNonce, v, r, s
        );
        emit Deposited(from, amount);
    }

    // ------------------------------------------------------------------ payouts

    /// @notice Pays `p.payee` if both the ECDSA and the WOTS+ signatures over the Payout digest are valid.
    function executePayout(Payout calldata p, bytes calldata ecdsaSig, WotsSig calldata q) external {
        if (revoked) revert IsRevoked();
        if (paused) revert IsPaused();
        if (block.timestamp > expiresAt) revert Expired();
        if (block.timestamp > p.deadline) revert DeadlinePassed();
        if (p.nonce != nonce) revert BadNonce();
        if (usedPayout[p.payoutId]) revert PayoutUsed();
        if (p.amount == 0) revert ZeroAmount();
        if (!allowed[p.payee]) revert PayeeNotAllowed();
        if (p.amount > perPayoutCap) revert OverPerPayoutCap();
        uint64 today = uint64(block.timestamp / 1 days);
        uint256 spent = today == day ? spentToday : 0;
        if (spent + p.amount > dailyCap) revert OverDailyCap();
        if (token.balanceOf(address(this)) < p.amount) revert InsufficientBalance();
        if (nextLeaf >= LEAF_COUNT - 1) revert TreeExhausted();

        bytes32 digest = digestPayout(p);
        _checkHybrid(digest, ecdsaSig, q);

        usedPayout[p.payoutId] = true;
        day = today;
        spentToday = spent + p.amount;
        token.safeTransfer(p.payee, p.amount);
        emit PayoutExecuted(p.payoutId, p.payee, p.amount, q.leafIndex, msg.sender);
    }

    // ------------------------------------------------------------------ policy

    /// @notice Owner-only path. Can only REMOVE a payee; adding one needs hybrid approval.
    function setPayee(address payee, bool allowed_) external onlyOwner {
        if (allowed_) revert NeedsHybridApproval();
        allowed[payee] = false;
        emit PayeeSet(payee, false);
    }

    /// @notice Hybrid path: add or remove a payee.
    function setPayee(address payee, bool allowed_, PolicyAuth calldata a) external {
        if (payee == address(0)) revert ZeroAddress();
        _checkPolicy(SET_PAYEE, keccak256(abi.encode(payee, allowed_)), a, false);
        allowed[payee] = allowed_;
        emit PayeeSet(payee, allowed_);
    }

    /// @notice Owner-only path. Can only lower caps or shorten expiry; anything looser needs hybrid approval.
    function setLimits(uint256 perPayoutCap_, uint256 dailyCap_, uint64 expiresAt_) external onlyOwner {
        if (perPayoutCap_ > perPayoutCap || dailyCap_ > dailyCap || expiresAt_ > expiresAt) {
            revert NeedsHybridApproval();
        }
        _setLimits(perPayoutCap_, dailyCap_, expiresAt_);
    }

    /// @notice Hybrid path: any change to caps and expiry.
    function setLimits(uint256 perPayoutCap_, uint256 dailyCap_, uint64 expiresAt_, PolicyAuth calldata a) external {
        _checkPolicy(SET_LIMITS, keccak256(abi.encode(perPayoutCap_, dailyCap_, expiresAt_)), a, false);
        _setLimits(perPayoutCap_, dailyCap_, expiresAt_);
    }

    /// @notice Installs a fresh key tree, approved by the current tree. May use the reserved last leaf.
    function rotateRoot(bytes32 newRoot, bytes32 newPubSeed, PolicyAuth calldata a) external {
        _checkPolicy(ROTATE_ROOT, keccak256(abi.encode(newRoot, newPubSeed)), a, true);
        merkleRoot = newRoot;
        pubSeed = newPubSeed;
        nextLeaf = 0;
        treeCount += 1;
        emit RootRotated(treeCount, newRoot, newPubSeed);
    }

    // ------------------------------------------------------------------ owner kill switches

    function pause() external onlyOwner {
        paused = true;
        emit Paused(true);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Paused(false);
    }

    /// @notice Disables payouts for good and returns the whole balance to the owner.
    function revoke() external onlyOwner {
        revoked = true;
        uint256 bal = token.balanceOf(address(this));
        if (bal > 0) token.safeTransfer(owner, bal);
        emit Revoked(bal);
    }

    /// @notice Returns unspent funds to the owner. Funds can only ever go to `owner` this way.
    function withdraw(uint256 amount) external onlyOwner {
        if (amount == 0) revert ZeroAmount();
        if (token.balanceOf(address(this)) < amount) revert InsufficientBalance();
        token.safeTransfer(owner, amount);
        emit Withdrawn(amount);
    }

    // ------------------------------------------------------------------ views

    function digestPayout(Payout calldata p) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(PAYOUT_TYPEHASH, p.payoutId, p.payee, p.amount, p.nonce, p.deadline))
        );
    }

    function digestPolicy(bytes32 action, bytes32 data, uint256 nonce_, uint64 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(POLICY_TYPEHASH, action, data, nonce_, deadline)));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function remainingLeaves() external view returns (uint32) {
        return LEAF_COUNT - nextLeaf;
    }

    function availableToday() external view returns (uint256) {
        uint256 spent = uint64(block.timestamp / 1 days) == day ? spentToday : 0;
        return spent >= dailyCap ? 0 : dailyCap - spent;
    }

    function balance() external view returns (uint256) {
        return token.balanceOf(address(this));
    }

    // ------------------------------------------------------------------ internals

    function _checkPolicy(bytes32 action, bytes32 data, PolicyAuth calldata a, bool isRotation) private {
        if (revoked) revert IsRevoked();
        if (block.timestamp > a.deadline) revert DeadlinePassed();
        if (a.nonce != nonce) revert BadNonce();
        if (!isRotation && nextLeaf >= LEAF_COUNT - 1) revert TreeExhausted();
        _checkHybrid(digestPolicy(action, data, a.nonce, a.deadline), a.ecdsaSig, a.q);
    }

    /// @dev Checks leaf order, ECDSA, then WOTS+, and consumes the leaf and the nonce.
    function _checkHybrid(bytes32 digest, bytes calldata ecdsaSig, WotsSig calldata q) private {
        if (q.leafIndex != nextLeaf || q.leafIndex >= LEAF_COUNT) revert WrongLeaf();
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, ecdsaSig);
        if (err != ECDSA.RecoverError.NoError || signer != owner) revert BadEcdsaSignature();
        if (!WotsPlus.verify(digest, q, pubSeed, merkleRoot)) revert BadHashSignature();
        nextLeaf = q.leafIndex + 1;
        nonce += 1;
        emit LeafUsed(treeCount, q.leafIndex, digest);
    }

    function _setLimits(uint256 perPayoutCap_, uint256 dailyCap_, uint64 expiresAt_) private {
        perPayoutCap = perPayoutCap_;
        dailyCap = dailyCap_;
        expiresAt = expiresAt_;
        emit LimitsSet(perPayoutCap_, dailyCap_, expiresAt_);
    }
}
