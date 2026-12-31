/** Where a balance comes from, when it is more than the yearly days. */
function sources({ type, yearly, carried, adjusted }) {
  const compOff = type === 'Comp Off';
  const parts = [];
  if (carried) parts.push(`${carried} carried forward`);
  if (adjusted) parts.push(`${adjusted > 0 ? '+' : ''}${adjusted} changed by HR`);
  if (parts.length) return [`${yearly} ${compOff ? 'earned' : 'for'} this year`, ...parts].join(', ');
  return compOff ? 'Earned by working on a day off or a holiday.' : '';
}

export default function LeaveBalances({ balances }) {
  return (
    <ul className="balance-list">
      {balances.map((balance) => {
        const unlimited = balance.entitlement === null;
        const usedPct = unlimited ? 0 : Math.min(100, (balance.used / (balance.entitlement || 1)) * 100);
        const pendingPct = unlimited
          ? 0
          : Math.min(100 - usedPct, (balance.pending / (balance.entitlement || 1)) * 100);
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
              <p className="field-hint">Unpaid leave does not count against your balance.</p>
            ) : (
              <>
              <div
                className="balance-track"
                role="img"
                aria-label={`${balance.type} leave: ${balance.used} used, ${balance.pending} pending, ${balance.remaining} remaining of ${balance.entitlement}`}
              >
                <span className="balance-used" style={{ width: `${usedPct}%` }} />
                <span className="balance-pending" style={{ width: `${pendingPct}%` }} />
              </div>
              {sources(balance) ? <p className="field-hint">{sources(balance)}</p> : null}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
