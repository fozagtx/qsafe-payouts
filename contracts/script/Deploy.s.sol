// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {QSafeTreasury} from "../src/QSafeTreasury.sol";
import {QSafeFactory} from "../src/QSafeFactory.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

/// @notice Deploys QSafeFactory (so anyone can create a treasury from the app), then the demo QSafeTreasury with the key tree root written by `make keygen`
///         (contracts/deploy-params.json: root, pubSeed, perPayoutCap, dailyCap, expiresAt).
///   - Aevum testnet and `make fork`: uses the real tUSD8.
///   - `make anvil` (chain 31337) only: deploys MockUSD8 first and mints 1,000 to the deployer.
///   OWNER (optional env) is the ECDSA owner; defaults to the deployer. anvil's public accounts
///   are refused as owner outside local chains.
///
///   make keygen && make deploy-aevum ACCOUNT=deployer
contract Deploy is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 constant ANVIL_CHAIN = 31337;
    uint256 constant FORK_CHAIN = 440050;
    string constant ANVIL_MNEMONIC = "test test test test test test test test test test test junk";

    function run() external returns (QSafeTreasury treasury, address token, QSafeFactory factory) {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/deploy-params.json"));
        bytes32 root = vm.parseJsonBytes32(json, ".root");
        bytes32 pubSeed = vm.parseJsonBytes32(json, ".pubSeed");
        uint256 perPayoutCap = vm.parseJsonUint(json, ".perPayoutCap");
        uint256 dailyCap = vm.parseJsonUint(json, ".dailyCap");
        uint64 expiresAt = uint64(vm.parseJsonUint(json, ".expiresAt"));

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        address owner = vm.envOr("OWNER", deployer);
        bool local = block.chainid == ANVIL_CHAIN || block.chainid == FORK_CHAIN;
        require(local || !isAnvilAccount(owner), "OWNER is a public anvil account. Use your own address.");

        if (AEVUM_TUSD8.code.length > 0) {
            token = AEVUM_TUSD8;
        } else {
            require(block.chainid == ANVIL_CHAIN, "tUSD8 not found on this chain. Check the RPC (Aevum testnet is 44005).");
            MockUSD8 mock = new MockUSD8();
            mock.mint(deployer, 1_000e6);
            token = address(mock);
        }
        factory = new QSafeFactory(IERC20(token));
        // Through the factory when the deployer is the owner, so the relayer recognises it like any user's treasury.
        treasury = owner == deployer
            ? QSafeTreasury(factory.create(root, pubSeed, perPayoutCap, dailyCap, expiresAt))
            : new QSafeTreasury(IERC20(token), owner, root, pubSeed, perPayoutCap, dailyCap, expiresAt);
        vm.stopBroadcast();

        console.log("chainId     ", block.chainid);
        console.log("block       ", block.number);
        console.log("token       ", token);
        console.log("owner       ", owner);
        console.log("QSafeFactory ", address(factory));
        console.log("QSafeTreasury", address(treasury));
    }

    function isAnvilAccount(address a) internal pure returns (bool) {
        for (uint32 i = 0; i < 10; i++) {
            if (vm.addr(vm.deriveKey(ANVIL_MNEMONIC, i)) == a) return true;
        }
        return false;
    }
}
