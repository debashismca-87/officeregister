export default function LeaveBalances({ balances }) {
  return (
    <ul className="balance-list">
      {balances.map((balance) => {
        const unlimited = balance.entitlement === null;
        const usedPct = unlimited ? 0 : Math.min(100, (balance.used / balance.entitlement) * 100);
        const pendingPct = unlimited
          ? 0
          : Math.min(100 - usedPct, (balance.pending / balance.entitlement) * 100);
        return (
          <li key={balance.type} className="balance-row">
            <div className="balance-top">
              <span className="balance-name">{balance.type}</span>
              <span className="balance-fig">
                {unlimited
                  ? `${balance.used} day${balance.used === 1 ? '' : 's'} taken · no cap`
                  : `${balance.remaining} of ${balance.entitlement} remaining${
                      balance.pending > 0 ? ` · ${balance.pending} pending` : ''
                    }`}
              </span>
            </div>
            {unlimited ? (
              <p className="field-hint">
                {balance.type === 'Comp Off'
                  ? 'Comp-off days have no annual cap.'
                  : 'Unpaid leave does not count against your balance.'}
              </p>
            ) : (
              <div
                className="balance-track"
                role="img"
                aria-label={`${balance.type} leave: ${balance.used} used, ${balance.pending} pending, ${balance.remaining} remaining of ${balance.entitlement}`}
              >
                <span className="balance-used" style={{ width: `${usedPct}%` }} />
                <span className="balance-pending" style={{ width: `${pendingPct}%` }} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
