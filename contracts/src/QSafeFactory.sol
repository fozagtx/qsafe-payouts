// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {QSafeTreasury} from "./QSafeTreasury.sol";

/// @title QSafeFactory
/// @notice Lets anyone create their own QSafeTreasury for one token. The caller becomes the owner,
///         so nobody can create a treasury in someone else's name. The registry lets the gasless
///         relayer check that an address really is a QSafeTreasury before it pays gas for it.
contract QSafeFactory {
    IERC20 public immutable token;

    /// @notice True for every treasury this factory created.
    mapping(address => bool) public isTreasury;
    /// @notice Treasuries created by each owner, oldest first.
    mapping(address => address[]) private _byOwner;

    event TreasuryCreated(address indexed treasury, address indexed owner, bytes32 merkleRoot);

    error ZeroAddress();

    constructor(IERC20 token_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
    }

    /// @notice Deploys a treasury owned by msg.sender, guarded by the WOTS+ key tree `merkleRoot`.
    function create(bytes32 merkleRoot, bytes32 pubSeed, uint256 perPayoutCap, uint256 dailyCap, uint64 expiresAt)
        external
        returns (address treasury)
    {
        treasury = address(new QSafeTreasury(token, msg.sender, merkleRoot, pubSeed, perPayoutCap, dailyCap, expiresAt));
        isTreasury[treasury] = true;
        _byOwner[msg.sender].push(treasury);
        emit TreasuryCreated(treasury, msg.sender, merkleRoot);
    }

    /// @notice Every treasury `owner` created here.
    function treasuriesOf(address owner) external view returns (address[] memory) {
        return _byOwner[owner];
    }
}
