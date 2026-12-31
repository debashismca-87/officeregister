/** Where salary is paid, and the numbers used on PF, ESI and tax papers. */
export default function PayDetails({ employee }) {
  const rows = [
    ['Bank', employee.bank_name],
    ['Account number', employee.bank_account],
    ['IFSC', employee.bank_ifsc],
    ['PAN', employee.pan],
    ['UAN (provident fund)', employee.uan],
    ['ESI number', employee.esi_number]
  ];
  return (
    <dl className="dl">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
