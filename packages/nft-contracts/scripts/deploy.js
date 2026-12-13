const { ethers, network } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("Set NFT_DEPLOYER_PRIVATE_KEY");
  const platform = process.env.NFT_PLATFORM_ADDRESS || deployer.address;
  const factory = await ethers.getContractFactory("VentixTicket");
  const contract = await factory.deploy(deployer.address, platform);
  await contract.waitForDeployment();
  process.stdout.write(
    `network=${network.name}\nadmin=${deployer.address}\nplatform=${platform}\nNFT_CONTRACT_ADDRESS=${await contract.getAddress()}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
