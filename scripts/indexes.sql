CREATE INDEX IF NOT EXISTS idx_hist_asof ON sleeper_history (asof, ticker);
CREATE INDEX IF NOT EXISTS idx_rel_ticker_date ON releases (ticker, date);
CREATE INDEX IF NOT EXISTS idx_rel_date ON releases (date);
CREATE INDEX IF NOT EXISTS idx_fil_ticker_date ON filings (ticker, date);
CREATE INDEX IF NOT EXISTS idx_fil_date ON filings (date);
CREATE INDEX IF NOT EXISTS idx_co_sector ON companies (sector);
CREATE INDEX IF NOT EXISTS idx_co_last_release ON companies (last_release);
CREATE INDEX IF NOT EXISTS idx_ss_rank ON sleeper_scores (rank);
