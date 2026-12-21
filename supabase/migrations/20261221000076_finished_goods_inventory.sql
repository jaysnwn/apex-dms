-- =============================================================================
-- 0076  Inventory shows finished goods only
--
-- Jay, 21 Dec 2026: "in conqrete system why is the pakaging, carton, seals,
-- warranty card in product inventory I dont want them there".
--
-- Packaging pieces, parts and consumables (products.item_type set, only in a
-- business with the supply chain on) leave the product catalogue, the stock
-- list and the stock value. They stay where they belong: Packaging (pieces,
-- stock, packing, printer orders) and Supply (batches, orders, costing).
--   - catalog          (Products, Inventory, billing and salesman pickers,
--                       stock entry and counts, reports): finished goods only.
--   - product_stock    (available / low / out, dashboard alerts): finished goods only.
--   - inventory_valuation (stock value): finished goods only.
-- Nothing else reads these views (checked: no function or view depends on
-- them besides search_catalog, which returns catalog rows). Apex has no item
-- types, so nothing changes for Apex.
--
-- Rollback: supabase/rollback/20261221000076_to_0075_down.sql
-- =============================================================================

create or replace view public.catalog as
 SELECT p.id,
    p.name,
    p.sku,
    p.barcode,
    p.hsn_code,
    p.description,
    p.brand_id,
    b.name AS brand_name,
    p.category_id,
    c.name AS category_name,
    p.unit_code,
    p.retailer_price,
    p.retailer_price_mode,
    p.mrp,
    p.mrp_mode,
    p.gst_rate,
    p.min_stock_qty,
    p.default_warehouse_id,
    p.default_location_id,
    p.is_active,
    ( SELECT pi.storage_path
           FROM product_images pi
          WHERE (pi.product_id = p.id)
          ORDER BY pi.is_primary DESC, pi.sort_order
         LIMIT 1) AS image_path,
    p.distributor_price,
    p.distributor_price_mode,
    p.created_at,
    p.search_text
   FROM ((products p
     JOIN brands b ON ((b.id = p.brand_id)))
     LEFT JOIN categories c ON ((c.id = p.category_id)))
  WHERE (is_active_user() AND (p.brand_id = ANY (( SELECT my_brand_ids() AS my_brand_ids)::uuid[])) AND p.item_type IS NULL);

create or replace view public.product_stock as
 SELECT p.id AS product_id,
    COALESCE(oh.on_hand, (0)::numeric) AS on_hand,
    COALESCE(r.reserved, (0)::numeric) AS reserved,
    (COALESCE(oh.on_hand, (0)::numeric) - COALESCE(r.reserved, (0)::numeric)) AS available,
    p.min_stock_qty,
    ((COALESCE(oh.on_hand, (0)::numeric) - COALESCE(r.reserved, (0)::numeric)) <= p.min_stock_qty) AS is_low,
    p.brand_id,
    ((COALESCE(oh.on_hand, (0)::numeric) - COALESCE(r.reserved, (0)::numeric)) <= (0)::numeric) AS is_out
   FROM ((products p
     LEFT JOIN ( SELECT soh.product_id,
            sum(soh.on_hand) AS on_hand
           FROM (stock_on_hand soh
             JOIN warehouses w ON ((w.id = soh.warehouse_id)))
          WHERE (w.purpose IS NULL)
          GROUP BY soh.product_id) oh ON ((oh.product_id = p.id)))
     LEFT JOIN stock_reserved r ON ((r.product_id = p.id)))
  WHERE (is_active_user() AND (p.brand_id = ANY (( SELECT my_brand_ids() AS my_brand_ids)::uuid[])) AND p.item_type IS NULL);

create or replace view public.inventory_valuation with (security_invoker = true) as
 SELECT p.id AS product_id,
    p.name,
    p.sku,
    p.brand_id,
    b.name AS brand_name,
    COALESCE(sum(sm.qty) FILTER (WHERE (w.purpose IS DISTINCT FROM 'rejected'::text)), (0)::numeric) AS on_hand,
    (COALESCE((sum((sm.qty * COALESCE(sb.unit_cost, sm.unit_cost))) FILTER (WHERE ((sm.movement_type = ANY (ARRAY['opening'::stock_movement_type, 'stock_in'::stock_movement_type])) AND (COALESCE(sb.unit_cost, sm.unit_cost) IS NOT NULL))) / NULLIF(sum(sm.qty) FILTER (WHERE ((sm.movement_type = ANY (ARRAY['opening'::stock_movement_type, 'stock_in'::stock_movement_type])) AND (COALESCE(sb.unit_cost, sm.unit_cost) IS NOT NULL))), (0)::numeric)),
        CASE
            WHEN (p.purchase_cost_mode = 'inclusive'::price_tax_mode) THEN (p.purchase_cost / ((1)::numeric + (p.gst_rate / (100)::numeric)))
            ELSE p.purchase_cost
        END))::numeric(12,2) AS avg_cost,
    ((COALESCE(sum(sm.qty) FILTER (WHERE (w.purpose IS DISTINCT FROM 'rejected'::text)), (0)::numeric) * COALESCE((sum((sm.qty * COALESCE(sb.unit_cost, sm.unit_cost))) FILTER (WHERE ((sm.movement_type = ANY (ARRAY['opening'::stock_movement_type, 'stock_in'::stock_movement_type])) AND (COALESCE(sb.unit_cost, sm.unit_cost) IS NOT NULL))) / NULLIF(sum(sm.qty) FILTER (WHERE ((sm.movement_type = ANY (ARRAY['opening'::stock_movement_type, 'stock_in'::stock_movement_type])) AND (COALESCE(sb.unit_cost, sm.unit_cost) IS NOT NULL))), (0)::numeric)),
        CASE
            WHEN (p.purchase_cost_mode = 'inclusive'::price_tax_mode) THEN (p.purchase_cost / ((1)::numeric + (p.gst_rate / (100)::numeric)))
            ELSE p.purchase_cost
        END)))::numeric(14,2) AS stock_value
   FROM ((((products p
     JOIN brands b ON ((b.id = p.brand_id)))
     LEFT JOIN stock_movements sm ON ((sm.product_id = p.id)))
     LEFT JOIN stock_batches sb ON ((sb.id = sm.batch_id)))
     LEFT JOIN warehouses w ON ((w.id = sm.warehouse_id)))
  WHERE p.item_type IS NULL
  GROUP BY p.id, b.name;
