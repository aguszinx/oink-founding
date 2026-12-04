import test from 'node:test';
import assert from 'node:assert/strict';
import {publicContributions} from '../supabase/functions/_shared/public-contributions.mjs';
test('publica salidas y pendientes sin contar dos veces, omitiendo datos privados',()=>{
 const summary=publicContributions([{tx_hash:'a',status:'pending',contribution_attempts:{display_name:null,requester_user_id:'privado'},contribution_outputs:[]},{tx_hash:'b',status:'confirmed',contribution_attempts:{display_name:'Ana'},contribution_outputs:[{output_index:0,status:'confirmed'},{output_index:1,status:'confirmed'}]},{tx_hash:'c',status:'unconfirmed',contribution_attempts:{display_name:'Juan'},contribution_outputs:[{output_index:0,status:'unconfirmed'}]}]);
 assert.equal(summary.pending_lovelace,0);assert.equal(summary.entries[0].status,'submitted');assert.equal(summary.confirmed_lovelace,4000000);assert.equal(summary.entries.length,4);assert.equal(JSON.stringify(summary).includes('privado'),false);
});
test('un hash sin verificar no infla los totales; solo cuentan salidas verificadas',()=>{
 const fake=Array.from({length:50},(_,i)=>({tx_hash:String(i).padStart(64,'0'),status:'pending',contribution_attempts:{display_name:'x'},contribution_outputs:[]}));
 const summary=publicContributions([...fake,{tx_hash:'d',status:'pending',contribution_attempts:{display_name:null},contribution_outputs:[{output_index:0,status:'pending'}]}]);
 assert.equal(summary.pending_lovelace,2000000);assert.equal(summary.confirmed_lovelace,0);
});
