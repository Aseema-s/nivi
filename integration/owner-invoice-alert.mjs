export function createOwnerInvoiceAlert({url, token, organizationId, ledger, fetcher = fetch}) {
  if (!url && !token) return null;
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash ||
      !token || /[\r\n]/.test(token)) {
    throw new Error('Configure an HTTPS owner invoice webhook and its server-side bearer token.');
  }
  return async function notify(receipt) {
    if (receipt.booksSync !== 'confirmed' || !/^\d{5,24}$/.test(receipt.invoiceId ?? '')) return;
    const key = `owner-invoice-${organizationId}-${receipt.invoiceId}`;
    const claim = await ledger.claim(key, {status: 'delivery_unknown'});
    if (!claim.created) return;

    let status = 'delivery_unknown';
    try {
      const response = await fetcher(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify({
          event: 'nivi.test.invoice.created',
          organizationId,
          invoiceId: receipt.invoiceId,
          salesOrderId: receipt.salesOrderId,
          amountMinor: receipt.amount,
          currency: receipt.currency,
        }),
      });
      if (!response.ok) throw new Error('Owner invoice webhook did not accept delivery.');
      status = 'accepted';
    } finally {
      await ledger.save(key, {status});
    }
  };
}
