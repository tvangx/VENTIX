// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";

/// @title Giấy chứng nhận vé VENTIX (ADR-0037). Chỉ nền tảng được mint, chuyển và thu hồi.
contract VentixTicket is ERC721URIStorage, AccessControl {
    bytes32 public constant PLATFORM_ROLE = keccak256("PLATFORM_ROLE");

    mapping(uint256 tokenId => bool) public revoked;

    event Revoked(uint256 indexed tokenId);

    error TransferRestricted();
    error RevokedToken(uint256 tokenId);

    constructor(address admin, address platform) ERC721("VENTIX Ticket", "VTX") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(PLATFORM_ROLE, platform);
    }

    function mint(address to, uint256 tokenId, string calldata uri) external onlyRole(PLATFORM_ROLE) {
        _mint(to, tokenId);
        _setTokenURI(tokenId, uri);
    }

    function platformTransfer(address to, uint256 tokenId) external onlyRole(PLATFORM_ROLE) {
        if (to == address(0)) revert ERC721InvalidReceiver(to);
        _requireOwned(tokenId);
        _update(to, tokenId, address(0));
    }

    /// @notice Vô hiệu chứng nhận nhưng giữ token để vẫn tra cứu được. Gọi lại không lỗi.
    function revoke(uint256 tokenId) external onlyRole(PLATFORM_ROLE) {
        _requireOwned(tokenId);
        if (revoked[tokenId]) return;
        revoked[tokenId] = true;
        emit Revoked(tokenId);
    }

    /// @dev Mọi đường mint/transfer/burn của ERC-721 đi qua đây, kể cả transferFrom do người giữ tự gọi.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        if (!hasRole(PLATFORM_ROLE, _msgSender())) revert TransferRestricted();
        if (revoked[tokenId]) revert RevokedToken(tokenId);
        return super._update(to, tokenId, auth);
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC721URIStorage, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}
