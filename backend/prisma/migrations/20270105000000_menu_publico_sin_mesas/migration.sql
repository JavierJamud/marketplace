-- Tiendas que dejaron de ser restaurante con el menú oculto: sus productos del menú quedaban fuera de la tienda.
UPDATE "Vendor" SET "menuPublic" = true WHERE "isRestaurant" = false AND "menuPublic" = false;
