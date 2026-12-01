-- produtos vindos do consumo de contrato: tira o prefixo "Item N · " do nome (pedido do Paulo, 01/12)
UPDATE "opportunity_items" oi SET "description" = regexp_replace(oi."description", '^Item [^·]{1,20} · ', '')
FROM "opportunities" o
WHERE o."id" = oi."opportunity_id" AND o."custom"->'_produtos_do_contrato' IS NOT NULL
  AND o."custom"->'_produtos_do_contrato' @> to_jsonb(ARRAY[oi."description"]);
--> statement-breakpoint
UPDATE "opportunities" SET "custom" = jsonb_set("custom", '{_produtos_do_contrato}', (
  SELECT coalesce(jsonb_agg(regexp_replace(x, '^Item [^·]{1,20} · ', '')), '[]'::jsonb) FROM jsonb_array_elements_text("custom"->'_produtos_do_contrato') x))
WHERE "custom"->'_produtos_do_contrato' IS NOT NULL;
