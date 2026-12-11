// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {QSafeFactory} from "../src/QSafeFactory.sol";
import {QSafeTreasury} from "../src/QSafeTreasury.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

contract QSafeFactoryTest is Test {
    QSafeFactory f;
    MockUSD8 token;
    address alice = makeAddr("alice");
    bytes32 constant ROOT = keccak256("root");
    bytes32 constant PUB = keccak256("pub");

    function setUp() public {
        token = new MockUSD8();
        f = new QSafeFactory(IERC20(address(token)));
    }

    function test_createMakesCallerTheOwner() public {
        vm.expectEmit(false, true, false, true);
        emit QSafeFactory.TreasuryCreated(address(0), alice, ROOT);
        vm.prank(alice);
        address a = f.create(ROOT, PUB, 100e6, 500e6, uint64(block.timestamp + 90 days));

        QSafeTreasury t = QSafeTreasury(a);
        assertEq(t.owner(), alice);
        assertEq(address(t.token()), address(token));
        assertEq(t.merkleRoot(), ROOT);
        assertEq(t.pubSeed(), PUB);
        assertEq(t.perPayoutCap(), 100e6);
        assertEq(t.dailyCap(), 500e6);
        assertTrue(f.isTreasury(a));
        assertEq(f.treasuriesOf(alice).length, 1);
        assertEq(f.treasuriesOf(alice)[0], a);
    }

    function test_unknownAddressIsNotATreasury() public {
        assertFalse(f.isTreasury(address(0xBEEF)));
        assertFalse(f.isTreasury(address(f)));
    }

    function test_eachCallerGetsTheirOwn() public {
        vm.prank(alice);
        address a = f.create(ROOT, PUB, 1, 1, uint64(block.timestamp + 1 days));
        address bob = makeAddr("bob");
        vm.prank(bob);
        address b = f.create(ROOT, PUB, 1, 1, uint64(block.timestamp + 1 days));
        assertTrue(a != b);
        assertEq(QSafeTreasury(b).owner(), bob);
        assertEq(f.treasuriesOf(alice).length, 1);
    }

    function test_zeroTokenReverts() public {
        vm.expectRevert(QSafeFactory.ZeroAddress.selector);
        new QSafeFactory(IERC20(address(0)));
    }
}
