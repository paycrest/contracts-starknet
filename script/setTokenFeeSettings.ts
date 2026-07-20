import {
  assertEnvironment,
  getGatewayContract,
  waitForTransaction,
  getProvider,
  getExplorerUrl,
  confirmContinue,
  formatAddress,
} from "./utils";
import { getNetworkConfig } from "./config";
import dotenv from "dotenv";

dotenv.config();

// Get network from command line args or default to SN_MAIN
const network = process.argv[2] || "SN_MAIN";

assertEnvironment();

async function setTokenFeeSettings() {
  console.log("\n  Setting Token Fee Settings");
  console.log(` Network: ${network}\n`);

  const networkConfig = getNetworkConfig(network);
  const tokenList = Object.entries(networkConfig.supportedTokens).map(([name, token]) => ({
    name,
    address: formatAddress(token.address),
    "Sender→Treasury": `${token.senderToTreasury / 1000}%`,
    "Provider→Treasury": `${token.providerToTreasury / 1000}%`,
  }));

  await confirmContinue({
    Network: network,
    "Tokens to configure": tokenList.length,
    "Fee Settings": tokenList,
  });

  try {
    const gatewayContract = await getGatewayContract(network);
    const provider = getProvider(network);

    console.log(` Connected to Gateway: ${gatewayContract.address}\n`);

    // Configure fee settings for each token
    for (const [tokenName, tokenConfig] of Object.entries(networkConfig.supportedTokens)) {
      try {
        console.log(` Setting fee settings for ${tokenName} (${formatAddress(tokenConfig.address)})...`);
        console.log(`   Treasury Fees:`);
        console.log(`     - Sender→Treasury: ${tokenConfig.senderToTreasury / 1000}% (${tokenConfig.senderToTreasury} BPS)`);
        console.log(`     - Provider→Treasury: ${tokenConfig.providerToTreasury / 1000}% (${tokenConfig.providerToTreasury} BPS)`);

        const tx = await gatewayContract.set_token_fee_settings(
          tokenConfig.address,
          tokenConfig.senderToTreasury,
          tokenConfig.providerToTreasury
        );

        console.log(`   Transaction hash: ${tx.transaction_hash}`);
        console.log(`   Explorer: ${getExplorerUrl(network, tx.transaction_hash)}`);
        await waitForTransaction(provider, tx.transaction_hash);
        console.log(` Fee settings configured for ${tokenName}!\n`);

      } catch (error) {
        console.error(` Failed to set fee settings for ${tokenName}:`, error);
        // Continue with next token
      }
    }

    console.log(" All token fee settings configured successfully!");

  } catch (error) {
    console.error("\n Failed to set token fee settings:", error);
    throw error;
  }
}

// Execute
setTokenFeeSettings()
  .then(() => {
    console.log("\n Token fee settings configuration complete!");
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

