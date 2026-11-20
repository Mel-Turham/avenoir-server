DELETE FROM "categories" AS c
USING (
  VALUES
    ('cat-meeting', 'Réunion'),
    ('cat-focus', 'Travail concentré'),
    ('cat-client', 'Client'),
    ('cat-personal', 'Personnel'),
    ('cat-sport', 'Sport'),
    ('cat-leave', 'Congé')
) AS d (id, name)
WHERE c."id" = d.id
  AND c."name" = d.name
  AND NOT EXISTS (
    SELECT 1 FROM "tasks" t
    WHERE t."workspace_id" = c."workspace_id" AND t."category_id" = c."id"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "events" e
    WHERE e."workspace_id" = c."workspace_id" AND e."category_id" = c."id"
  );
