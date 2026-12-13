require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");

// Khóa chỉ lấy từ môi trường của shell; không có giá trị mặc định và không đọc file .env.
const { NFT_RPC_URL, NFT_DEPLOYER_PRIVATE_KEY } = process.env;

/** @type {import("hardhat/config").HardhatUserConfig} */
module.exports = {
  solidity: {
    version: "0.8.28",
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" },
  },
  networks: {
    amoy: {
      url: NFT_RPC_URL || "https://polygon-amoy.drpc.org",
      chainId: 80002,
      accounts: NFT_DEPLOYER_PRIVATE_KEY ? [NFT_DEPLOYER_PRIVATE_KEY] : [],
    },
  },
};
