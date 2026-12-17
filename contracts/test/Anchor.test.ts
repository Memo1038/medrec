import { expect } from 'chai';
import { ethers } from 'hardhat';

const DAY = 20261217;
const ROOT = '0x' + 'ab'.repeat(32);

async function deploy() {
  const [owner, other] = await ethers.getSigners();
  const Anchor = await ethers.getContractFactory('Anchor');
  const anchor = await Anchor.deploy();
  await anchor.waitForDeployment();
  return { anchor, owner, other };
}

describe('Anchor', () => {
  it('lets the owner anchor a day and stores the root', async () => {
    const { anchor } = await deploy();
    await anchor.anchor(DAY, ROOT);
    expect(await anchor.roots(DAY)).to.equal(ROOT);
  });

  it('emits Anchored(day, root)', async () => {
    const { anchor } = await deploy();
    await expect(anchor.anchor(DAY, ROOT)).to.emit(anchor, 'Anchored').withArgs(DAY, ROOT);
  });

  it('reverts AlreadyAnchored on a second anchor of the same day', async () => {
    const { anchor } = await deploy();
    await anchor.anchor(DAY, ROOT);
    await expect(anchor.anchor(DAY, '0x' + 'cd'.repeat(32)))
      .to.be.revertedWithCustomError(anchor, 'AlreadyAnchored')
      .withArgs(DAY);
    expect(await anchor.roots(DAY)).to.equal(ROOT);
  });

  it('reverts for a non-owner', async () => {
    const { anchor, other } = await deploy();
    await expect(anchor.connect(other).anchor(DAY, ROOT)).to.be.revertedWithCustomError(anchor, 'NotOwner');
  });

  it('reads zero for a day that was never anchored', async () => {
    const { anchor } = await deploy();
    expect(await anchor.roots(20260101)).to.equal(ethers.ZeroHash);
  });

  it('rejects a zero root', async () => {
    const { anchor } = await deploy();
    await expect(anchor.anchor(DAY, ethers.ZeroHash)).to.be.revertedWithCustomError(anchor, 'EmptyRoot');
  });
});
