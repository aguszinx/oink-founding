select cron.schedule('oink-reconcile', '* * * * *', 'select public.dispatch_contribution_reconciliation()');
