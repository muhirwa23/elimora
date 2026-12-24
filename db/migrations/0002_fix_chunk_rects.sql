-- Early builds stored paragraph rectangles as JSON text; turn them into JSON arrays.
update chunks set rects = (rects #>> '{}')::jsonb where jsonb_typeof(rects) = 'string';
