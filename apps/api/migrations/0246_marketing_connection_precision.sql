-- O código compara updated_at como Date do JavaScript (milissegundos). Com microssegundos no banco, a conexão salva uma
-- única vez nunca casava: a coleta diária a pulava em silêncio e a coleta manual acusava mudança de conexão.
ALTER TABLE mkt_social_connections ALTER COLUMN updated_at TYPE timestamptz(3);
