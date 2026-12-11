// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {QSafeTreasury} from "../../src/QSafeTreasury.sol";
import {WotsSig} from "../../src/lib/WotsPlus.sol";
import {Signing} from "../Signing.sol";
import {HashSig} from "../HashSig.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// @notice QSafeTreasury against the REAL tUSD8 on a local fork of Aevum testnet. No funds needed.
///         Run with: make test-fork
contract AevumForkTest is Test {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);
    bytes32 constant MASTER = keccak256("fork master");
    bytes32 constant PUB = keccak256("fork pub");

    QSafeTreasury t;
    address owner;
    uint256 ownerKey;
    address payee = makeAddr("payee");
    bytes32[16] nodes;

    function setUp() public {
        (owner, ownerKey) = makeAddrAndKey("owner");
        bytes32 root;
        (nodes, root) = HashSig.buildTree(MASTER, PUB);
        t = new QSafeTreasury(TUSD8, owner, root, PUB, 100e6, 500e6, uint64(block.timestamp + 30 days));
    }

    function _ecdsa(bytes32 d) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, d);
        return abi.encodePacked(r, s, v);
    }

    function test_fork_eip3009Deposit_hybridPayout_and_attack() public {
        assertEq(block.chainid, 44005, "run with --fork-url aevum");
        // Gasless deposit with the real tUSD8's EIP-3009.
        deal(address(TUSD8), owner, 200e6);
        Signing.Auth memory a = Signing.Auth({
            from: owner, to: address(t), value: 200e6, validAfter: 0,
            validBefore: block.timestamp + 1 hours, nonce: keccak256("fork-dep")
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, ownerKey, TUSD8.DOMAIN_SEPARATOR(), a);
        t.depositWithAuthorization(owner, 200e6, 0, a.validBefore, a.nonce, v, r, s);
        assertEq(TUSD8.balanceOf(address(t)), 200e6);

        // Allowlist with hybrid approval.
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes32 pd = t.digestPolicy(t.SET_PAYEE(), keccak256(abi.encode(payee, true)), t.nonce(), dl);
        t.setPayee(payee, true, QSafeTreasury.PolicyAuth(t.nonce(), dl, _ecdsa(pd), HashSig.sign(pd, MASTER, PUB, 0, nodes)));

        // Stolen ECDSA key, forged WOTS+: blocked.
        QSafeTreasury.Payout memory drain = QSafeTreasury.Payout(keccak256("drain"), payee, 100e6, t.nonce(), dl);
        bytes32 dd = t.digestPayout(drain);
        bytes32 fm = keccak256("attacker");
        (bytes32[16] memory fake,) = HashSig.buildTree(fm, PUB);
        vm.expectRevert(QSafeTreasury.BadHashSignature.selector);
        t.executePayout(drain, _ecdsa(dd), HashSig.sign(dd, fm, PUB, 1, fake));

        // Real hybrid payout: succeeds.
        QSafeTreasury.Payout memory p = QSafeTreasury.Payout(keccak256("real"), payee, 25e6, t.nonce(), dl);
        bytes32 d = t.digestPayout(p);
        uint256 g = gasleft();
        t.executePayout(p, _ecdsa(d), HashSig.sign(d, MASTER, PUB, 1, nodes));
        emit log_named_uint("executePayout gas (real tUSD8)", g - gasleft());
        assertEq(TUSD8.balanceOf(payee), 25e6);
    }
}
