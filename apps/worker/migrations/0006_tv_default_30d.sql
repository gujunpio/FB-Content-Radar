-- Set default TV display window to 30 days while preserving saved intervalSeconds and topLimit
UPDATE settings
SET value_json = json_set(value_json, '$.window', '30d')
WHERE key = 'tv';
