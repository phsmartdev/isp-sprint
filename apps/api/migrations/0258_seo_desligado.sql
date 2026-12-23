UPDATE "tenant_modules" SET "disabled_features" = array_append("disabled_features", 'marketing.seo') WHERE "module" = 'marketing' AND NOT ('marketing.seo' = ANY("disabled_features"));
