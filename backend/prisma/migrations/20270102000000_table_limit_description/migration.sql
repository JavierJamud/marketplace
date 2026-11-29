-- Bloque 170: el tope de mesas ya no rechaza el registro; decide cuántas se muestran y reciben pedidos. Solo se cambia la
-- explicación que ve el admin si sigue siendo la original (si la editó, se respeta).
UPDATE "PlanFeature"
SET "description" = 'Cuántas mesas se muestran y reciben pedidos. Al registrar un restaurante se guardan todas las que indique; las que pasen del tope se activan al subir de plan. Vacío = ilimitado.',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'maxTables'
  AND "description" = 'Cuántas mesas puede tener. Se cumple al crear una mesa y al registrar un restaurante. Vacío = ilimitado.';
