// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @title SignalChallengeMarket — binary parimutuel challenge staking for LENITNES (Agentic Markets, Hedera testnet)
/// @notice All value is in tinybar (1 HBAR = 100_000_000 tinybar). Never compare against `1 ether`.
/// @notice Trusted resolver model for the hackathon demo; resolver rotation is explicit. Future work: oracle/dispute.
contract SignalChallengeMarket {
    enum Outcome { Unresolved, Yes, No, Invalid }

    struct Market {
        bool exists;
        uint64 closeTime;
        uint64 resolutionDeadline;
        uint256 yesPool;
        uint256 noPool;
        Outcome outcome;
        bytes32 evidenceHash;
        address resolver;
    }

    mapping(bytes32 => Market) public markets;
    // claimHash => participant => side => amount (tinybar)
    mapping(bytes32 => mapping(address => mapping(bool => uint256))) public stakes;
    mapping(bytes32 => mapping(address => bool)) public claimed;

    address public owner;

    event MarketCreated(bytes32 indexed claimHash, uint64 closeTime, uint64 resolutionDeadline, address resolver);
    event Staked(bytes32 indexed claimHash, address indexed participant, bool yes, uint256 amount);
    event Resolved(bytes32 indexed claimHash, Outcome outcome, bytes32 evidenceHash);
    event Claimed(bytes32 indexed claimHash, address indexed participant, uint256 payout);
    event InvalidRefunded(bytes32 indexed claimHash, address indexed participant, uint256 refund);

    error MarketExists();
    error NoSuchMarket();
    error StakingClosed();
    error ZeroStake();
    error NotResolver();
    error AlreadyResolved();
    error ResolutionTooEarly();
    error NotClaimable();
    error AlreadyClaimed();
    error TransferFailed();
    error BadWindow();

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function createMarket(bytes32 claimHash, uint64 closeTime, uint64 resolutionDeadline) external {
        if (markets[claimHash].exists) revert MarketExists();
        if (closeTime <= block.timestamp || resolutionDeadline <= closeTime) revert BadWindow();
        markets[claimHash] = Market({
            exists: true,
            closeTime: closeTime,
            resolutionDeadline: resolutionDeadline,
            yesPool: 0,
            noPool: 0,
            outcome: Outcome.Unresolved,
            evidenceHash: bytes32(0),
            resolver: msg.sender
        });
        emit MarketCreated(claimHash, closeTime, resolutionDeadline, msg.sender);
    }

    function _stake(bytes32 claimHash, bool yes) internal {
        Market storage m = markets[claimHash];
        if (!m.exists) revert NoSuchMarket();
        if (m.outcome != Outcome.Unresolved) revert AlreadyResolved();
        if (block.timestamp >= m.closeTime) revert StakingClosed();
        if (msg.value == 0) revert ZeroStake();
        stakes[claimHash][msg.sender][yes] += msg.value;
        if (yes) m.yesPool += msg.value;
        else m.noPool += msg.value;
        emit Staked(claimHash, msg.sender, yes, msg.value);
    }

    function backYes(bytes32 claimHash) external payable {
        _stake(claimHash, true);
    }

    function backNo(bytes32 claimHash) external payable {
        _stake(claimHash, false);
    }

    function resolve(bytes32 claimHash, Outcome outcome, bytes32 evidenceHash) external {
        Market storage m = markets[claimHash];
        if (!m.exists) revert NoSuchMarket();
        if (msg.sender != m.resolver) revert NotResolver();
        if (m.outcome != Outcome.Unresolved) revert AlreadyResolved();
        if (block.timestamp < m.closeTime) revert ResolutionTooEarly();
        // Zero-participation or single-sided markets resolve Invalid so stakes are refundable.
        if (m.yesPool == 0 || m.noPool == 0) {
            m.outcome = Outcome.Invalid;
        } else {
            require(outcome == Outcome.Yes || outcome == Outcome.No, "bad outcome");
            m.outcome = outcome;
        }
        m.evidenceHash = evidenceHash;
        emit Resolved(claimHash, m.outcome, evidenceHash);
    }

    function expireUnresolved(bytes32 claimHash) external {
        Market storage m = markets[claimHash];
        if (!m.exists) revert NoSuchMarket();
        if (m.outcome != Outcome.Unresolved) revert AlreadyResolved();
        require(block.timestamp > m.resolutionDeadline, "deadline not passed");
        m.outcome = Outcome.Invalid;
        emit Resolved(claimHash, Outcome.Invalid, bytes32(0));
    }

    /// @notice Pull payout: winners split the losing pool pro rata; Invalid refunds stakes.
    function claim(bytes32 claimHash) external {
        Market storage m = markets[claimHash];
        if (!m.exists) revert NoSuchMarket();
        if (m.outcome == Outcome.Unresolved) revert NotClaimable();
        if (claimed[claimHash][msg.sender]) revert AlreadyClaimed();
        uint256 yesStake = stakes[claimHash][msg.sender][true];
        uint256 noStake = stakes[claimHash][msg.sender][false];
        if (yesStake == 0 && noStake == 0) revert NotClaimable();
        claimed[claimHash][msg.sender] = true;

        uint256 payout = 0;
        if (m.outcome == Outcome.Invalid) {
            payout = yesStake + noStake;
            (bool ok, ) = payable(msg.sender).call{value: payout}("");
            if (!ok) revert TransferFailed();
            emit InvalidRefunded(claimHash, msg.sender, payout);
            return;
        }
        uint256 winningStake = m.outcome == Outcome.Yes ? yesStake : noStake;
        if (winningStake == 0) {
            emit Claimed(claimHash, msg.sender, 0);
            return;
        }
        uint256 winningPool = m.outcome == Outcome.Yes ? m.yesPool : m.noPool;
        uint256 losingPool = m.outcome == Outcome.Yes ? m.noPool : m.yesPool;
        payout = winningStake + (winningStake * losingPool) / winningPool;
        (bool ok2, ) = payable(msg.sender).call{value: payout}("");
        if (!ok2) revert TransferFailed();
        emit Claimed(claimHash, msg.sender, payout);
    }

    function getMarket(bytes32 claimHash)
        external
        view
        returns (
            bool exists,
            uint64 closeTime,
            uint64 resolutionDeadline,
            uint256 yesPool,
            uint256 noPool,
            Outcome outcome,
            bytes32 evidenceHash,
            address resolver
        )
    {
        Market storage m = markets[claimHash];
        return (m.exists, m.closeTime, m.resolutionDeadline, m.yesPool, m.noPool, m.outcome, m.evidenceHash, m.resolver);
    }
}
