import { execSync, execFileSync } from "child_process";
import { existsSync, readdirSync } from "fs";
import * as os from "os";
import * as path from "path";

import {
  assertDeployerEnvironment,
  getGatewayContract,
  getDeployerAccount,
  getDeployerIdentity,
  loadCompiledContract,
  waitForTransaction,
  getProvider,
  getExplorerUrl,
  confirmContinue,
  getStrkBalanceWei,
} from "./utils";
import dotenv from "dotenv";
import { hash } from "starknet";

dotenv.config();

// Get network from command line args or default to SN_SEPOLIA
const network = process.argv[2] || "SN_SEPOLIA";

assertDeployerEnvironment();

/** Cairo package root (`paycrest/`), where `Scarb.toml` lives — required for `sncast verify`. */
const PAYCREST_PACKAGE_ROOT = path.resolve(__dirname, "..");

/**
 * Resolve real `sncast` binary. asdf shims run `exec asdf` and fail if `asdf` is not on PATH
 * (common in Cursor/npm). Calling installs/.../bin/sncast avoids the shim entirely.
 */
function resolveSncastBinary(): string | null {
  const installs = path.join(os.homedir(), ".asdf", "installs", "starknet-foundry");
  if (!existsSync(installs)) return null;
  const versions = readdirSync(installs).filter((v) =>
    existsSync(path.join(installs, v, "bin", "sncast"))
  );
  if (versions.length === 0) return null;
  versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const latest = versions[versions.length - 1];
  return path.join(installs, latest, "bin", "sncast");
}

function runSncastVerify(networkName: string, classHash: string): void {
  const args = [
    "verify",
    "--class-hash",
    classHash,
    "--contract-name",
    "Gateway",
    "--verifier",
    "voyager",
    "--network",
    networkName,
  ];
  const execOpts = { stdio: "inherit" as const, cwd: PAYCREST_PACKAGE_ROOT };
  const direct = resolveSncastBinary();
  if (direct) {
    execFileSync(direct, args, execOpts);
    return;
  }
  execSync(["sncast", ...args].join(" "), { ...execOpts, shell: "/bin/sh" });
}

async function upgradeGateway() {
  console.log("\n Upgrading Paycrest Gateway");
  console.log(` Network: ${network}\n`);

  try {
    const deployerIdentity = getDeployerIdentity();
    console.log(` Deployer Address (configured): ${deployerIdentity.configuredAddress}`);
    console.log(` Deployer Public Key (from private key): ${deployerIdentity.publicKey}\n`);

    const gatewayContract = await getGatewayContract(network);
    const provider = getProvider(network);
    const account = getDeployerAccount(network);

    console.log(` Current Gateway Address: ${gatewayContract.address}\n`);

    await confirmContinue({
      Network: network,
      "Gateway Address": gatewayContract.address,
      "Deployer Address": deployerIdentity.configuredAddress,
      "Derived Public Key": deployerIdentity.publicKey,
      Action: "Upgrade to new implementation",
    });

    console.log(" Loading new compiled contract...");
    const { sierra, casm } = await loadCompiledContract("Gateway");
    const computedClassHash = hash.computeContractClassHash(sierra);
    console.log(`   Computed class hash: ${computedClassHash}`);

    let newClassHash = computedClassHash;
    let alreadyDeclared = false;
    try {
      await provider.getClassByHash(computedClassHash);
      alreadyDeclared = true;
      console.log("\n Class already declared on-chain — skipping declare.");
    } catch {
      alreadyDeclared = false;
    }

    if (!alreadyDeclared) {
      console.log("\n Declaring new contract class...");
      const declarePayload = { contract: sierra, casm: casm };
      const feePreview = await account.estimateDeclareFee(declarePayload);
      const strkWei = await getStrkBalanceWei(network, deployerIdentity.configuredAddress);
      console.log(` Estimated declare overall_fee (FRI): ${feePreview.overall_fee.toString()}`);
      console.log(` Deployer STRK balance (smallest unit): ${strkWei.toString()}`);
      if (strkWei < feePreview.overall_fee) {
        throw new Error(
          `Deployer STRK balance is below the node's estimated declare fee. ` +
            `Add STRK to ${deployerIdentity.configuredAddress} (fees are paid in STRK, not ETH/USDC). ` +
            `Estimated declare fee (FRI): ${feePreview.overall_fee}, STRK balance (wei): ${strkWei}.`
        );
      }
      const declareResponse = await account.declareIfNot(declarePayload, {
        resourceBounds: feePreview.resourceBounds,
      });

      if (declareResponse.transaction_hash) {
        console.log(`   Declaration TX: ${declareResponse.transaction_hash}`);
        console.log(`   Explorer: ${getExplorerUrl(network, declareResponse.transaction_hash)}`);
        await waitForTransaction(provider, declareResponse.transaction_hash);
      }

      newClassHash = declareResponse.class_hash || computedClassHash;
    }

    console.log(`   Class Hash: ${newClassHash}`);

    // Skip upgrade tx when proxy already points at this class.
    const currentImpl = await provider.getClassHashAt(gatewayContract.address);
    console.log(`   Current implementation: ${currentImpl}`);
    if (BigInt(currentImpl) === BigInt(newClassHash)) {
      console.log("\n Proxy already at this class hash — nothing to upgrade.");
      return {
        contractAddress: gatewayContract.address,
        newClassHash,
        transactionHash: undefined,
      };
    }

    // Upgrade the contract to the new class hash
    console.log("\n Upgrading contract...");
    const upgradeTx = await gatewayContract.upgrade(newClassHash);

    console.log(`   Upgrade TX: ${upgradeTx.transaction_hash}`);
    console.log(`   Explorer: ${getExplorerUrl(network, upgradeTx.transaction_hash)}`);
    await waitForTransaction(provider, upgradeTx.transaction_hash);

    const networkName = network === "SN_MAIN" ? "mainnet" : "sepolia";
    const verifyCommand = `sncast verify --class-hash ${newClassHash} --contract-name Gateway --verifier voyager --network ${networkName}`;

    console.log(
      `\n Verifying class on Voyager (optional)…\n` +
        ` (cwd: ${PAYCREST_PACKAGE_ROOT} — must match directory containing Scarb.toml)\n\n` +
        `${verifyCommand}\n`
    );
    try {
      runSncastVerify(networkName, String(newClassHash));
    } catch (verifyErr) {
      const status =
        verifyErr &&
        typeof verifyErr === "object" &&
        "status" in verifyErr
          ? (verifyErr as { status?: number }).status
          : undefined;
      console.warn("\n Verification step skipped or failed (on-chain upgrade already succeeded).");
      if (status === 127) {
        console.warn(
          " `sncast` was not found. Install Starknet Foundry: https://docs.swmansion.com/starknet-foundry/"
        );
      }
      console.warn(" Run this later to verify on Voyager:\n");
      console.warn(`   ${verifyCommand}\n`);
    }

    console.log("\n Gateway upgraded successfully!");
    console.log(`   Contract Address (unchanged): ${gatewayContract.address}`);
    console.log(`   New Class Hash: ${newClassHash}`);

    return {
      contractAddress: gatewayContract.address,
      newClassHash,
      transactionHash: upgradeTx.transaction_hash,
    };
  } catch (error) {
    console.error("\n Upgrade failed.");
    const err = error as { baseError?: { code?: number; data?: string; message?: string } };
    if (err.baseError) {
      console.error(" Starknet RPC:", err.baseError.message, err.baseError.code);
      if (err.baseError.data) console.error(" ", err.baseError.data);
    } else {
      console.error(error);
    }
    throw error;
  }
}

// Execute upgrade
upgradeGateway()
  .then((result) => {
    console.log("\n Upgrade complete!");
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

