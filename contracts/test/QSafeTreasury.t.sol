// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {QSafeTreasury} from "../src/QSafeTreasury.sol";
import {WotsPlus, WotsSig} from "../src/lib/WotsPlus.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {HashSig} from "./HashSig.sol";
import {Signing} from "./Signing.sol";

/// @dev Exposes the library so a WotsSig built in memory reaches it as calldata.
contract WotsHarness {
    function verify(bytes32 digest, WotsSig calldata q, bytes32 pubSeed, bytes32 root) external pure returns (bool) {
        return WotsPlus.verify(digest, q, pubSeed, root);
    }

    function leafPublicKey(bytes32 digest, WotsSig calldata q, bytes32 pubSeed) external pure returns (bytes32) {
        return WotsPlus.leafPublicKey(digest, q, pubSeed);
    }
}

contract QSafeTreasuryTest is Test {
    MockUSD8 token;
    QSafeTreasury t;
    WotsHarness harness;

    address owner;
    uint256 ownerKey;
    address payee = makeAddr("payee");
    address relayer = makeAddr("relayer");

    bytes32 constant MASTER = keccak256("qsafe test master seed");
    bytes32 constant PUB = keccak256("qsafe test pub seed");
    bytes32[16] nodes;
    bytes32 root;

    uint256 constant CAP = 100e6;
    uint256 constant DAILY = 250e6;
    uint256 idCounter;

    function setUp() public {
        vm.warp(1_800_000_000);
        (owner, ownerKey) = makeAddrAndKey("owner");
        (nodes, root) = HashSig.buildTree(MASTER, PUB);
        token = new MockUSD8();
        harness = new WotsHarness();
        t = new QSafeTreasury(
            IERC20(address(token)), owner, root, PUB, CAP, DAILY, uint64(block.timestamp + 30 days)
        );
        token.mint(address(t), 1_000e6);

        // Allowlist the payee with hybrid approval (consumes leaf 0).
        QSafeTreasury.PolicyAuth memory a =
            _policyAuth(t.SET_PAYEE(), keccak256(abi.encode(payee, true)), ownerKey, MASTER, PUB, nodes);
        vm.prank(relayer);
        t.setPayee(payee, true, a);
        assertTrue(t.allowed(payee));
        assertEq(t.nextLeaf(), 1);
    }

    // ------------------------------------------------------------------ helpers

    function _payout(address to, uint256 amount) internal returns (QSafeTreasury.Payout memory p) {
        p = QSafeTreasury.Payout({
            payoutId: keccak256(abi.encode("payout", ++idCounter)),
            payee: to,
            amount: amount,
            nonce: t.nonce(),
            deadline: uint64(block.timestamp + 1 hours)
        });
    }

    function _ecdsa(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signPayout(QSafeTreasury.Payout memory p)
        internal
        view
        returns (bytes memory sig, WotsSig memory q)
    {
        bytes32 d = t.digestPayout(p);
        sig = _ecdsa(ownerKey, d);
        q = HashSig.sign(d, MASTER, PUB, t.nextLeaf(), nodes);
    }

    function _policyAuth(
        bytes32 action,
        bytes32 data,
        uint256 key,
        bytes32 master,
        bytes32 pub,
        bytes32[16] memory tree
    ) internal view returns (QSafeTreasury.PolicyAuth memory a) {
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes32 d = t.digestPolicy(action, data, t.nonce(), deadline);
        a = QSafeTreasury.PolicyAuth({
            nonce: t.nonce(),
            deadline: deadline,
            ecdsaSig: _ecdsa(key, d),
            q: HashSig.sign(d, master, pub, t.nextLeaf(), tree)
        });
    }

    /// The attacker's WOTS+ attempt: a full signature from a key tree they generated themselves.
    function _attackerWots(bytes32 d) internal view returns (WotsSig memory) {
        bytes32 m = keccak256("attacker master");
        (bytes32[16] memory fakeNodes,) = HashSig.buildTree(m, PUB);
        return HashSig.sign(d, m, PUB, t.nextLeaf(), fakeNodes);
    }

    // ------------------------------------------------------------------ TS <-> Solidity agreement

    function test_fixture_typescriptSignatureVerifiesOnChain() public view {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/test/fixtures/hashsig.json"));
        bytes32 fMaster = vm.parseJsonBytes32(json, ".masterSeed");
        bytes32 fPub = vm.parseJsonBytes32(json, ".pubSeed");
        bytes32 fRoot = vm.parseJsonBytes32(json, ".root");
        bytes32 digest = vm.parseJsonBytes32(json, ".digest");
        bytes32[] memory leaves = vm.parseJsonBytes32Array(json, ".leaves");
        bytes32[] memory chains = vm.parseJsonBytes32Array(json, ".chains");

        WotsSig memory q;
        q.leafIndex = uint32(vm.parseJsonUint(json, ".leafIndex"));
        for (uint256 i; i < 67; ++i) q.chains[i] = chains[i];
        q.proof = vm.parseJsonBytes32Array(json, ".proof");

        // The contract accepts the TypeScript signature ...
        assertTrue(harness.verify(digest, q, fPub, fRoot), "TS signature rejected");
        assertEq(harness.leafPublicKey(digest, q, fPub), leaves[q.leafIndex], "leaf pk mismatch");
        // ... and the Solidity test signer builds the same tree as TypeScript.
        (, bytes32 solRoot) = HashSig.buildTree(fMaster, fPub);
        assertEq(solRoot, fRoot, "root mismatch");
        assertEq(HashSig.compressedPk(fMaster, fPub, 0), leaves[0], "leaf 0 mismatch");
    }

    function test_verify_rejectsTamperedDigestAndProof() public view {
        bytes32 d = keccak256("x");
        WotsSig memory q = HashSig.sign(d, MASTER, PUB, 3, nodes);
        assertTrue(harness.verify(d, q, PUB, root));
        assertFalse(harness.verify(keccak256("y"), q, PUB, root));
        q.proof[2] = bytes32(uint256(q.proof[2]) ^ 1);
        assertFalse(harness.verify(d, q, PUB, root));
        q.proof = new bytes32[](3);
        assertFalse(harness.verify(d, q, PUB, root));
    }

    // ------------------------------------------------------------------ happy path

    function test_hybridPayout_paysPayee() public {
        QSafeTreasury.Payout memory p = _payout(payee, 40e6);
        (bytes memory sig, WotsSig memory q) = _signPayout(p);
        vm.expectEmit(true, true, true, true, address(t));
        emit QSafeTreasury.PayoutExecuted(p.payoutId, payee, 40e6, 1, relayer);
        vm.prank(relayer);
        uint256 g = gasleft();
        t.executePayout(p, sig, q);
        emit log_named_uint("executePayout gas", g - gasleft());

        assertEq(token.balanceOf(payee), 40e6);
        assertEq(t.nextLeaf(), 2);
        assertEq(t.nonce(), 2);
        assertEq(t.remainingLeaves(), 14);
        assertEq(t.availableToday(), DAILY - 40e6);
        assertTrue(t.usedPayout(p.payoutId));
    }

    // ------------------------------------------------------------------ Q-Day: stolen ECDSA key

    function test_attack_stolenKey_foreignWots_reverts() public {
        QSafeTreasury.Payout memory p = _payout(payee, CAP);
        bytes32 d = t.digestPayout(p);
        bytes memory sig = _ecdsa(ownerKey, d); // the attacker HAS the owner key
        WotsSig memory q = _attackerWots(d);
        vm.expectRevert(QSafeTreasury.BadHashSignature.selector);
        t.executePayout(p, sig, q);
        assertEq(token.balanceOf(payee), 0);
    }

    function test_attack_stolenKey_replayedLeafSignature_reverts() public {
        // A legit payout reveals leaf 1's signature on-chain ...
        QSafeTreasury.Payout memory p = _payout(payee, 10e6);
        (bytes memory sig, WotsSig memory q) = _signPayout(p);
        t.executePayout(p, sig, q);
        // ... the attacker reuses that revealed leaf for a new drain.
        QSafeTreasury.Payout memory drain = _payout(payee, CAP);
        bytes memory dsig = _ecdsa(ownerKey, t.digestPayout(drain));
        vm.expectRevert(QSafeTreasury.WrongLeaf.selector);
        t.executePayout(drain, dsig, q);
    }

    function test_attack_stolenKey_revealedSigAtCurrentLeafIndex_reverts() public {
        QSafeTreasury.Payout memory p = _payout(payee, 10e6);
        (bytes memory sig, WotsSig memory q) = _signPayout(p);
        t.executePayout(p, sig, q);
        // Same chain values relabelled with the next index: the digest and leaf both differ.
        QSafeTreasury.Payout memory drain = _payout(payee, CAP);
        q.leafIndex = t.nextLeaf();
        bytes memory dsig = _ecdsa(ownerKey, t.digestPayout(drain));
        vm.expectRevert(QSafeTreasury.BadHashSignature.selector);
        t.executePayout(drain, dsig, q);
    }

    function test_attack_stolenKey_cannotLoosenViaOwnerPath() public {
        address thief = makeAddr("thief");
        uint64 exp = t.expiresAt();
        vm.startPrank(owner);
        vm.expectRevert(QSafeTreasury.NeedsHybridApproval.selector);
        t.setPayee(thief, true);
        vm.expectRevert(QSafeTreasury.NeedsHybridApproval.selector);
        t.setLimits(CAP * 10, DAILY, exp);
        vm.expectRevert(QSafeTreasury.NeedsHybridApproval.selector);
        t.setLimits(CAP, DAILY * 10, exp);
        vm.expectRevert(QSafeTreasury.NeedsHybridApproval.selector);
        t.setLimits(CAP, DAILY, exp + 1);
        vm.stopPrank();
    }

    function test_attack_stolenKey_cannotAddPayeeOrRotateWithForeignWots() public {
        address thief = makeAddr("thief");
        bytes32 m = keccak256("attacker master");
        (bytes32[16] memory fake, bytes32 fakeRoot) = HashSig.buildTree(m, PUB);

        QSafeTreasury.PolicyAuth memory a =
            _policyAuth(t.SET_PAYEE(), keccak256(abi.encode(thief, true)), ownerKey, m, PUB, fake);
        vm.expectRevert(QSafeTreasury.BadHashSignature.selector);
        t.setPayee(thief, true, a);

        a = _policyAuth(t.ROTATE_ROOT(), keccak256(abi.encode(fakeRoot, PUB)), ownerKey, m, PUB, fake);
        vm.expectRevert(QSafeTreasury.BadHashSignature.selector);
        t.rotateRoot(fakeRoot, PUB, a);
    }

    function test_wrongEcdsaSigner_reverts() public {
        (, uint256 otherKey) = makeAddrAndKey("other");
        QSafeTreasury.Payout memory p = _payout(payee, 10e6);
        bytes32 d = t.digestPayout(p);
        WotsSig memory q = HashSig.sign(d, MASTER, PUB, t.nextLeaf(), nodes);
        vm.expectRevert(QSafeTreasury.BadEcdsaSignature.selector);
        t.executePayout(p, _ecdsa(otherKey, d), q);
    }

    // ------------------------------------------------------------------ policy checks

    function _expectPayoutRevert(QSafeTreasury.Payout memory p, bytes4 sel) internal {
        (bytes memory sig, WotsSig memory q) = _signPayout(p);
        vm.expectRevert(sel);
        t.executePayout(p, sig, q);
    }

    function test_revert_payeeNotAllowed() public {
        _expectPayoutRevert(_payout(makeAddr("stranger"), 1e6), QSafeTreasury.PayeeNotAllowed.selector);
    }

    function test_revert_overPerPayoutCap() public {
        _expectPayoutRevert(_payout(payee, CAP + 1), QSafeTreasury.OverPerPayoutCap.selector);
    }

    function test_revert_overDailyCap_thenResetsNextDay() public {
        for (uint256 i; i < 2; ++i) {
            QSafeTreasury.Payout memory p = _payout(payee, CAP);
            (bytes memory sig, WotsSig memory q) = _signPayout(p);
            t.executePayout(p, sig, q);
        }
        _expectPayoutRevert(_payout(payee, 51e6), QSafeTreasury.OverDailyCap.selector);
        vm.warp(block.timestamp + 1 days);
        QSafeTreasury.Payout memory p2 = _payout(payee, 51e6);
        (bytes memory sig2, WotsSig memory q2) = _signPayout(p2);
        t.executePayout(p2, sig2, q2);
        assertEq(t.spentToday(), 51e6);
    }

    function test_revert_expired() public {
        vm.warp(t.expiresAt() + 1);
        QSafeTreasury.Payout memory p = _payout(payee, 1e6);
        _expectPayoutRevert(p, QSafeTreasury.Expired.selector);
    }

    function test_revert_deadlinePassed() public {
        QSafeTreasury.Payout memory p = _payout(payee, 1e6);
        (bytes memory sig, WotsSig memory q) = _signPayout(p);
        vm.warp(p.deadline + 1);
        vm.expectRevert(QSafeTreasury.DeadlinePassed.selector);
        t.executePayout(p, sig, q);
    }

    function test_revert_paused_and_unpause() public {
        vm.prank(owner);
        t.pause();
        QSafeTreasury.Payout memory p = _payout(payee, 1e6);
        (bytes memory sig, WotsSig memory q) = _signPayout(p);
        vm.expectRevert(QSafeTreasury.IsPaused.selector);
        t.executePayout(p, sig, q);
        vm.prank(owner);
        t.unpause();
        t.executePayout(p, sig, q);
        assertEq(token.balanceOf(payee), 1e6);
    }

    function test_revoke_returnsBalanceAndBlocksPayouts() public {
        vm.prank(owner);
        t.revoke();
        assertEq(token.balanceOf(owner), 1_000e6);
        assertEq(token.balanceOf(address(t)), 0);
        _expectPayoutRevert(_payout(payee, 1e6), QSafeTreasury.IsRevoked.selector);
    }

    function test_onlyOwner_killSwitches() public {
        vm.startPrank(relayer);
        vm.expectRevert(QSafeTreasury.NotOwner.selector);
        t.pause();
        vm.expectRevert(QSafeTreasury.NotOwner.selector);
        t.revoke();
        vm.expectRevert(QSafeTreasury.NotOwner.selector);
        t.withdraw(1);
        vm.stopPrank();
    }

    function test_withdraw() public {
        vm.prank(owner);
        t.withdraw(300e6);
        assertEq(token.balanceOf(owner), 300e6);
        vm.prank(owner);
        vm.expectRevert(QSafeTreasury.InsufficientBalance.selector);
        t.withdraw(800e6);
    }

    function test_revert_replayedPayoutId_and_badNonce() public {
        QSafeTreasury.Payout memory p = _payout(payee, 1e6);
        (bytes memory sig, WotsSig memory q) = _signPayout(p);
        t.executePayout(p, sig, q);
        // Same id, fresh nonce and leaf.
        QSafeTreasury.Payout memory again = _payout(payee, 1e6);
        again.payoutId = p.payoutId;
        _expectPayoutRevert(again, QSafeTreasury.PayoutUsed.selector);
        // Stale nonce.
        QSafeTreasury.Payout memory stale = _payout(payee, 1e6);
        stale.nonce = 0;
        _expectPayoutRevert(stale, QSafeTreasury.BadNonce.selector);
    }

    function test_owner_canTightenWithEcdsaOnly() public {
        vm.startPrank(owner);
        t.setLimits(CAP / 2, DAILY / 2, t.expiresAt() - 1 days);
        t.setPayee(payee, false);
        vm.stopPrank();
        assertEq(t.perPayoutCap(), CAP / 2);
        assertFalse(t.allowed(payee));
        assertEq(t.nextLeaf(), 1, "tightening uses no leaf");
    }

    function test_hybridSetLimits_canRaise() public {
        QSafeTreasury.PolicyAuth memory a = _policyAuth(
            t.SET_LIMITS(), keccak256(abi.encode(CAP * 2, DAILY * 2, uint64(block.timestamp + 60 days))), ownerKey, MASTER, PUB, nodes
        );
        t.setLimits(CAP * 2, DAILY * 2, uint64(block.timestamp + 60 days), a);
        assertEq(t.perPayoutCap(), CAP * 2);
    }

    // ------------------------------------------------------------------ rotation and exhaustion

    function test_rotateRoot_resetsLeaves_oldTreeFails() public {
        bytes32 m2 = keccak256("second master");
        bytes32 p2 = keccak256("second pub");
        (bytes32[16] memory nodes2, bytes32 root2) = HashSig.buildTree(m2, p2);
        QSafeTreasury.PolicyAuth memory a =
            _policyAuth(t.ROTATE_ROOT(), keccak256(abi.encode(root2, p2)), ownerKey, MASTER, PUB, nodes);
        t.rotateRoot(root2, p2, a);
        assertEq(t.merkleRoot(), root2);
        assertEq(t.nextLeaf(), 0);
        assertEq(t.treeCount(), 1);

        // Old tree no longer works.
        _expectPayoutRevert(_payout(payee, 1e6), QSafeTreasury.BadHashSignature.selector);
        // New tree does.
        QSafeTreasury.Payout memory p = _payout(payee, 1e6);
        bytes32 d = t.digestPayout(p);
        t.executePayout(p, _ecdsa(ownerKey, d), HashSig.sign(d, m2, p2, 0, nodes2));
        assertEq(token.balanceOf(payee), 1e6);
    }

    function test_lastLeafReservedForRotation() public {
        // Use leaves 1..14 for payouts (leaf 0 went to setUp).
        for (uint256 i; i < 14; ++i) {
            vm.warp(block.timestamp + 1 days);
            QSafeTreasury.Payout memory p = _payout(payee, 1e6);
            (bytes memory sig, WotsSig memory q) = _signPayout(p);
            t.executePayout(p, sig, q);
        }
        assertEq(t.nextLeaf(), 15);
        _expectPayoutRevert(_payout(payee, 1e6), QSafeTreasury.TreeExhausted.selector);
        // Leaf 15 still rotates.
        bytes32 m2 = keccak256("second master");
        (, bytes32 root2) = HashSig.buildTree(m2, PUB);
        QSafeTreasury.PolicyAuth memory a =
            _policyAuth(t.ROTATE_ROOT(), keccak256(abi.encode(root2, PUB)), ownerKey, MASTER, PUB, nodes);
        t.rotateRoot(root2, PUB, a);
        assertEq(t.nextLeaf(), 0);
    }

    // ------------------------------------------------------------------ deposits

    function test_deposit_byTransferFrom() public {
        address funder = makeAddr("funder");
        token.mint(funder, 50e6);
        vm.startPrank(funder);
        token.approve(address(t), 50e6);
        t.deposit(50e6);
        vm.stopPrank();
        assertEq(token.balanceOf(address(t)), 1_050e6);
    }

    function test_deposit_byEip3009() public {
        (address funder, uint256 fk) = makeAddrAndKey("funder");
        token.mint(funder, 50e6);
        Signing.Auth memory a = Signing.Auth({
            from: funder,
            to: address(t),
            value: 50e6,
            validAfter: 0,
            validBefore: block.timestamp + 1 hours,
            nonce: keccak256("dep-1")
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, fk, token.DOMAIN_SEPARATOR(), a);
        vm.prank(relayer);
        t.depositWithAuthorization(funder, 50e6, 0, a.validBefore, a.nonce, v, r, s);
        assertEq(token.balanceOf(address(t)), 1_050e6);
    }
}
