// A wallet exit without a result does not prove whether a transaction was submitted.
export function interruptedPayment(saved, projectId, search) {
  if (!saved || saved.projectId !== projectId || !saved.attemptId) return false;
  return !new URLSearchParams(search).has('result');
}
export const interruptedPaymentMessage = 'Volviste sin una confirmación de la billetera. Si cancelaste el pago, no se envió ningún aporte. Si lo aprobaste, Oink buscará la transacción durante 24 horas desde que preparaste el intento; después podés recuperarla ingresando su hash. Podés volver a intentarlo.';

export function paymentStorageKey(attemptId) {
  return `oink-payment:${attemptId}`;
}

// Only a stored completion for the currently displayed project and attempt
// may retire its link. Other tabs and later retries must remain untouched.
export function isSubmittedPayment(record, projectId, attemptId) {
  return Boolean(attemptId && record?.projectId === projectId && record?.attemptId === attemptId && record?.status === 'submitted');
}

// Keep the record available for later returns of other transactions from the
// same intent; the server is responsible for idempotence and chain validation.
export async function submitPaymentReturn({saved, txHash, submit, storage}) {
  await submit({action:'submitted', attemptId:saved.attemptId, txHash});
  storage.setItem(paymentStorageKey(saved.attemptId), JSON.stringify({...saved, status:'submitted'}));
}

export function watchSubmittedPayment({windowTarget, documentTarget, storage, projectId, attemptId, onSubmitted}) {
  let notified = false;
  const check = () => {
    if (notified) return;
    try {
      const record = JSON.parse(storage.getItem(paymentStorageKey(attemptId)) || 'null');
      if (!isSubmittedPayment(record, projectId, attemptId)) return;
      notified = true;
      onSubmitted();
    } catch { /* Storage may be unavailable; the chain reconciler still runs. */ }
  };
  const onStorage = event => {
    if (event.storageArea === storage && event.key === paymentStorageKey(attemptId)) check();
  };
  const onVisible = () => { if (documentTarget.visibilityState === 'visible') check(); };
  windowTarget.addEventListener('storage', onStorage);
  documentTarget.addEventListener('visibilitychange', onVisible);
  check();
  return () => {
    windowTarget.removeEventListener('storage', onStorage);
    documentTarget.removeEventListener('visibilitychange', onVisible);
  };
}
