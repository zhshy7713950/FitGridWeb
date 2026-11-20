UPDATE market_instruments
SET eastmoney = CASE
  WHEN code = 'AAPL.US' OR yahoo = 'AAPL' THEN '105.AAPL'
  WHEN code = 'QQQ.US' OR yahoo = 'QQQ' THEN '105.QQQ'
  WHEN code = 'SPY.US' OR yahoo = 'SPY' THEN '107.SPY'
  WHEN code = 'SCHD.US' OR yahoo = 'SCHD' THEN '107.SCHD'
END
WHERE market = 'us'
  AND eastmoney IS NULL
  AND (
    code IN ('AAPL.US', 'QQQ.US', 'SPY.US', 'SCHD.US')
    OR yahoo IN ('AAPL', 'QQQ', 'SPY', 'SCHD')
  );
