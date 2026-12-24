-- The user asked: Джорджик sends no regular reminders. Stops the check that ran twice an hour. Safe to run more than once.
select cron.unschedule('rt-dog-watch') where exists (select 1 from cron.job where jobname = 'rt-dog-watch');
select 'Reminders off' as status, (select count(*) from cron.job where jobname = 'rt-dog-watch') as left_over;
