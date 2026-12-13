-- Documents : taille maximale portée de 10 Mo à 20 Mo (fiche et bucket de stockage)
alter table public.documents drop constraint if exists documents_size_bytes_check;
alter table public.documents add constraint documents_size_bytes_check
  check (size_bytes > 0 and size_bytes <= 20971520);

update storage.buckets set file_size_limit = 20971520 where id = 'documents';
