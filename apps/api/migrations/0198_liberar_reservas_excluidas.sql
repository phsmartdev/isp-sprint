-- negociações excluídas antes de 01/12 deixaram o saldo reservado nos itens do contrato: libera
UPDATE "contract_opportunity_lines" l SET "status" = 'liberada', "updated_at" = now()
FROM "opportunities" o
WHERE o."id" = l."opportunity_id" AND o."deleted_at" IS NOT NULL AND l."status" = 'reservada';
