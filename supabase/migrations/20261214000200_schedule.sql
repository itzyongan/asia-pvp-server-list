select cron.schedule('refresh-java-directory', '* * * * *', 'select directory_private.queue_refresh()');
