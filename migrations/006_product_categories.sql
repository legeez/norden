-- Norden Trading — editable product categories (Admin -> Product Categories)
-- Run this ONCE in Supabase: SQL Editor -> New query -> paste -> Run.
-- It is safe to run more than once. Until you run it the website keeps its four built-in categories.

create table if not exists product_categories (
  id         bigint generated always as identity primary key,
  key        text not null unique,
  name_en    text not null,
  name_am    text not null default '',
  blurb_en   text not null default '',
  blurb_am   text not null default '',
  order_num  integer not null default 1
);
alter table product_categories enable row level security;

insert into product_categories (key, name_en, name_am, blurb_en, blurb_am, order_num)
select * from (values
  ('boq', 'BOQ Templates', 'የመጠን ዝርዝር (BOQ) ቅጾች', 'Bill of Quantities formats in Excel, ready to fill in.', 'ለመሙላት ዝግጁ የሆኑ የExcel የመጠን ዝርዝር ቅጾች።', 1),
  ('cost_breakdown', 'Cost Breakdown Sheets', 'የወጪ ትንተና ሉሆች', 'Unit rate analysis and cost build-up workbooks in Excel.', 'የዋጋ ትንተና እና የወጪ ስሌት የExcel ሰነዶች።', 2),
  ('agreement', 'Agreements & Contracts', 'ስምምነቶች እና ውሎች', 'Editable Word agreements for construction work and supply.', 'ለግንባታ ስራ እና አቅርቦት የሚሆኑ ሊስተካከሉ የሚችሉ የWord ስምምነቶች።', 3),
  ('other', 'Other Documents', 'ሌሎች ሰነዶች', 'Other construction documents and forms.', 'ሌሎች የግንባታ ሰነዶች እና ቅጾች።', 4)
) as v(key, name_en, name_am, blurb_en, blurb_am, order_num)
where not exists (select 1 from product_categories);
