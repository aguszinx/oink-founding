import test from 'node:test';
import assert from 'node:assert/strict';
import {interruptedPayment, interruptedPaymentMessage} from '../src/lib/payment-return.mjs';

test('un regreso sin resultado permite reintentar sin asegurar que hubo cancelación', () => {
  const attempt = {projectId:'project-a', attemptId:'attempt-a', donor:'Ale', anonymous:false};
  assert.equal(interruptedPayment(attempt, 'project-a', ''), true);
  assert.match(interruptedPaymentMessage, /Si cancelaste/);
  assert.match(interruptedPaymentMessage, /24 horas/);
  assert.match(interruptedPaymentMessage, /hash/);
  assert.equal(interruptedPayment(attempt, 'project-a', '?result=wallet-response'), false);
  assert.equal(interruptedPayment(attempt, 'project-b', ''), false);
  assert.equal(interruptedPayment(null, 'project-a', ''), false);
  assert.equal(interruptedPayment({projectId:'project-a'}, 'project-a', ''), false);
});

test('solo el intento enviado de este proyecto retira su enlace', async () => {
  const {isSubmittedPayment, paymentStorageKey} = await import('../src/lib/payment-return.mjs');
  const sent = {projectId:'project-a', attemptId:'attempt-a', status:'submitted'};
  assert.equal(paymentStorageKey('attempt-a'), 'oink-payment:attempt-a');
  assert.equal(isSubmittedPayment(sent, 'project-a', 'attempt-a'), true);
  assert.equal(isSubmittedPayment({...sent, status:'prepared'}, 'project-a', 'attempt-a'), false);
  assert.equal(isSubmittedPayment(sent, 'project-a', 'attempt-b'), false);
  assert.equal(isSubmittedPayment(sent, 'project-b', 'attempt-a'), false);
  assert.equal(isSubmittedPayment(null, 'project-a', 'attempt-a'), false);
});


test('eventos entre pestañas retiran solo el enlace correcto y se recuperan al volver a la pestaña', async () => {
  const {watchSubmittedPayment,paymentStorageKey} = await import('../src/lib/payment-return.mjs');
  const values=new Map();const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
  const win=new EventTarget(),doc=new EventTarget();doc.visibilityState='hidden';let hits=0;
  const stop=watchSubmittedPayment({windowTarget:win,documentTarget:doc,storage,projectId:'a',attemptId:'one',onSubmitted:()=>hits++});
  const emit=(key,area=storage)=>{const e=new Event('storage');Object.defineProperties(e,{key:{value:key},storageArea:{value:area}});win.dispatchEvent(e)};
  storage.setItem(paymentStorageKey('two'),JSON.stringify({projectId:'a',attemptId:'two',status:'submitted'}));emit(paymentStorageKey('two'));assert.equal(hits,0);
  storage.setItem(paymentStorageKey('one'),JSON.stringify({projectId:'a',attemptId:'one',status:'submitted'}));emit(paymentStorageKey('one'),{});assert.equal(hits,0);
  doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));assert.equal(hits,1);
  emit(paymentStorageKey('one'));assert.equal(hits,1);stop();
});

test('retornos concurrentes de un intento envían ambos hashes; fallas no lo marcan enviado', async () => {
  const {submitPaymentReturn,paymentStorageKey}=await import('../src/lib/payment-return.mjs');
  const values=new Map(),storage={setItem:(k,v)=>values.set(k,v)};const saved={projectId:'a',attemptId:'one',status:'prepared'};let calls=[];
  let release;const gate=new Promise(resolve=>release=resolve);
  const submit=async input=>{calls.push(input);await gate};
  const a=submitPaymentReturn({saved,txHash:'hash-a',submit,storage}),b=submitPaymentReturn({saved,txHash:'hash-b',submit,storage});
  assert.equal(values.size,0);release();await Promise.all([a,b]);assert.deepEqual(calls.map(x=>x.txHash),['hash-a','hash-b']);assert.equal(JSON.parse(values.get(paymentStorageKey('one'))).status,'submitted');
  values.clear();await assert.rejects(submitPaymentReturn({saved,txHash:'bad',submit:async()=>{throw Error('falló')},storage}));assert.equal(values.size,0);
});
