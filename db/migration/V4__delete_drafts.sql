CREATE OR REPLACE FUNCTION trg_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status <> 'DRAFT' THEN
            RAISE EXCEPTION 'Удалять можно только черновики (version_id=%)', OLD.version_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN OLD;
    END IF;
    IF NEW.document_id <> OLD.document_id OR NEW.version_major <> OLD.version_major OR NEW.version_minor <> OLD.version_minor
       OR NEW.author_id <> OLD.author_id OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'Идентификаторы версии % изменять нельзя', OLD.version_id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF (NEW.content_text <> OLD.content_text OR NEW.content_hash <> OLD.content_hash
        OR NEW.source_file_key IS DISTINCT FROM OLD.source_file_key OR NEW.change_note IS DISTINCT FROM OLD.change_note)
       AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'DRAFT') THEN
        RAISE EXCEPTION 'Содержимое опубликованной версии % изменять нельзя', OLD.version_id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.status <> OLD.status AND NOT ((OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHED')
                                      OR (OLD.status = 'PUBLISHED' AND NEW.status = 'REPLACED')) THEN
        RAISE EXCEPTION 'Недопустимый переход статуса % -> %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END $$;
