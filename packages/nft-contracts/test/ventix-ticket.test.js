const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("VentixTicket", () => {
  let contract, admin, platform, holder, other;
  const id = 1n;
  const uri = "ipfs://example";

  beforeEach(async () => {
    [admin, platform, holder, other] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("VentixTicket");
    contract = await factory.deploy(admin.address, platform.address);
  });
  const mint = () => contract.connect(platform).mint(holder.address, id, uri);

  it("only the platform mints, and a token id mints once", async () => {
    await expect(
      contract.connect(other).mint(other.address, id, uri),
    ).to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount");
    await mint();
    expect(await contract.ownerOf(id)).to.equal(holder.address);
    expect(await contract.tokenURI(id)).to.equal(uri);
    await expect(mint()).to.be.reverted;
  });

  it("blocks the holder from transferring, also through an approved operator", async () => {
    await mint();
    await expect(
      contract.connect(holder).transferFrom(holder.address, other.address, id),
    ).to.be.revertedWithCustomError(contract, "TransferRestricted");
    await contract.connect(holder).approve(other.address, id);
    await expect(
      contract
        .connect(other)
        ["safeTransferFrom(address,address,uint256)"](holder.address, other.address, id),
    ).to.be.revertedWithCustomError(contract, "TransferRestricted");
    await expect(
      contract.connect(holder).platformTransfer(other.address, id),
    ).to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount");
  });

  it("lets the platform move a ticket, even from an address with no key", async () => {
    const keyless = ethers.getAddress(`0x${"ab".repeat(20)}`);
    await contract.connect(platform).mint(keyless, id, uri);
    await expect(contract.connect(platform).platformTransfer(other.address, id))
      .to.emit(contract, "Transfer")
      .withArgs(keyless, other.address, id);
    await expect(
      contract.connect(platform).platformTransfer(ethers.ZeroAddress, id),
    ).to.be.revertedWithCustomError(contract, "ERC721InvalidReceiver");
    await expect(
      contract.connect(platform).platformTransfer(other.address, 2n),
    ).to.be.revertedWithCustomError(contract, "ERC721NonexistentToken");
  });

  it("revocation is idempotent, keeps the token readable and freezes it", async () => {
    await mint();
    await expect(contract.connect(other).revoke(id)).to.be.reverted;
    await expect(contract.connect(platform).revoke(id)).to.emit(contract, "Revoked").withArgs(id);
    await expect(contract.connect(platform).revoke(id)).not.to.emit(contract, "Revoked");
    expect(await contract.revoked(id)).to.equal(true);
    expect(await contract.ownerOf(id)).to.equal(holder.address);
    await expect(
      contract.connect(platform).platformTransfer(other.address, id),
    ).to.be.revertedWithCustomError(contract, "RevokedToken");
  });

  it("lets the admin rotate a compromised platform wallet", async () => {
    await contract.connect(admin).revokeRole(await contract.PLATFORM_ROLE(), platform.address);
    await expect(mint()).to.be.revertedWithCustomError(
      contract,
      "AccessControlUnauthorizedAccount",
    );
  });
});
