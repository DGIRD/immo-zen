-- Nombre de lignes de chaque table (public et auth), pour vérifier la restauration.
select format('%I.%I', schemaname, tablename) || ' ' || (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', schemaname, tablename), false, true, '')))[1]::text
  from pg_tables where schemaname in ('public', 'auth') order by 1;
