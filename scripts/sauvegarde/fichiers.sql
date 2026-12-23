-- Fichiers déposés : casier, nom, chemin encodé pour l'adresse de téléchargement.
select o.bucket_id, o.name,
       (select string_agg(case when b between 48 and 57 or b between 65 and 90 or b between 97 and 122 or b in (45, 46, 47, 95, 126) then chr(b) else '%' || upper(lpad(to_hex(b), 2, '0')) end, '' order by i)
          from (select i, get_byte(convert_to(o.bucket_id || '/' || o.name, 'UTF8'), i) as b from generate_series(0, octet_length(convert_to(o.bucket_id || '/' || o.name, 'UTF8')) - 1) i) x)
  from storage.objects o where o.name not like '%/.emptyFolderPlaceholder' order by 1, 2;
