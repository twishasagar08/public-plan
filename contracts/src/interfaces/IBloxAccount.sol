// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// Mirrors of the Bloxchain EngineBlox types (v1.1.0), so this repo compiles without the Bloxchain sources.
/// Field order must match EngineBlox exactly: the structs are ABI-encoded into calls to a deployed BasicAccount.
library Blox {
    enum TxStatus {
        UNDEFINED,
        PENDING,
        EXECUTING,
        PROCESSING_PAYMENT,
        CANCELLED,
        COMPLETED,
        FAILED
    }

    enum TxAction {
        EXECUTE_TIME_DELAY_REQUEST,
        EXECUTE_TIME_DELAY_APPROVE,
        EXECUTE_TIME_DELAY_CANCEL,
        SIGN_META_REQUEST_AND_APPROVE,
        SIGN_META_APPROVE,
        SIGN_META_CANCEL,
        EXECUTE_META_REQUEST_AND_APPROVE,
        EXECUTE_META_APPROVE,
        EXECUTE_META_CANCEL
    }

    struct TxParams {
        address requester;
        address target;
        uint256 value;
        uint256 gasLimit;
        bytes32 operationType;
        bytes4 executionSelector;
        bytes executionParams;
    }

    struct MetaTxParams {
        uint256 chainId;
        uint256 nonce;
        address handlerContract;
        bytes4 handlerSelector;
        TxAction action;
        uint256 deadline;
        uint256 maxGasPrice;
        address signer;
    }

    struct PaymentDetails {
        address recipient;
        uint256 nativeTokenAmount;
        address erc20TokenAddress;
        uint256 erc20TokenAmount;
    }

    struct TxRecord {
        uint256 txId;
        uint256 releaseTime;
        TxStatus status;
        TxParams params;
        bytes32 message;
        bytes32 resultHash;
        PaymentDetails payment;
    }

    struct MetaTransaction {
        TxRecord txRecord;
        MetaTxParams params;
        bytes32 message;
        bytes signature;
        bytes data;
    }

    struct FunctionPermission {
        bytes4 functionSelector;
        uint16 grantedActionsBitmap;
        bytes4[] handlerForSelectors;
    }

    struct ConfigAction {
        uint8 actionType;
        bytes data;
    }

    bytes32 internal constant OWNER_ROLE = keccak256("OWNER_ROLE");
    bytes32 internal constant BROADCASTER_ROLE = keccak256("BROADCASTER_ROLE");

    string internal constant META_TUPLE =
        "(((uint256,uint256,uint8,(address,address,uint256,uint256,bytes32,bytes4,bytes),bytes32,bytes32,(address,uint256,address,uint256)),(uint256,uint256,address,bytes4,uint8,uint256,uint256,address),bytes32,bytes,bytes))";

    bytes4 internal constant ERC20_TRANSFER = bytes4(keccak256("transfer(address,uint256)"));
    bytes32 internal constant ERC20_TRANSFER_OP = keccak256("ERC20_TRANSFER");
    bytes4 internal constant REQUEST_AND_APPROVE_EXECUTION =
        bytes4(keccak256(abi.encodePacked("requestAndApproveExecution", META_TUPLE)));
}

interface IBloxAccount {
    function owner() external view returns (address);
    function getBroadcasters() external view returns (address[] memory);
    function getTransaction(uint256 txId) external view returns (Blox.TxRecord memory);

    function createMetaTxParams(
        address handlerContract,
        bytes4 handlerSelector,
        Blox.TxAction action,
        uint256 deadline,
        uint256 maxGasPrice,
        address signer
    ) external view returns (Blox.MetaTxParams memory);

    function generateUnsignedMetaTransactionForNew(
        address requester,
        address target,
        uint256 value,
        uint256 gasLimit,
        bytes32 operationType,
        bytes4 executionSelector,
        bytes memory executionParams,
        Blox.MetaTxParams memory metaTxParams
    ) external view returns (Blox.MetaTransaction memory);

    function generateUnsignedMetaTransactionForExisting(uint256 txId, Blox.MetaTxParams memory metaTxParams)
        external
        view
        returns (Blox.MetaTransaction memory);

    function requestAndApproveExecution(Blox.MetaTransaction memory metaTx) external returns (uint256);
    function roleConfigBatchRequestAndApprove(Blox.MetaTransaction memory metaTx) external returns (uint256);
    function guardConfigBatchRequestAndApprove(Blox.MetaTransaction memory metaTx) external returns (uint256);
    function updateTimeLockRequestAndApprove(Blox.MetaTransaction memory metaTx) external returns (uint256);

    function updateBroadcasterRequest(address newBroadcaster, address currentBroadcaster) external returns (uint256);
    function updateBroadcasterDelayedApproval(uint256 txId) external returns (uint256);
    function updateBroadcasterApprovalWithMetaTx(Blox.MetaTransaction memory metaTx) external returns (uint256);
    function updateBroadcasterCancellation(uint256 txId) external returns (uint256);
}

interface IBloxFactory {
    function cloneBlox(address owner, address broadcaster, address recovery, uint256 timeLockPeriodSec)
        external
        returns (address);
}
