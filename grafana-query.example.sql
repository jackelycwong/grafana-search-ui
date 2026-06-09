SELECT
  FORMAT_TIMESTAMP('%Y-%m-%d %H:%M:%S', datetime) AS datetime,
  title,
  namespace,
  package_name,
  package_version,
  category,
  error_code,
  level_name,
  context_str,
  message
FROM `<project>.<dataset>.<table>`
WHERE datetime BETWEEN TIMESTAMP('{{start}}') AND TIMESTAMP('{{end}}')
  AND (
    '{{keyword_sql}}' = ''
    OR LOWER(CONCAT(
      COALESCE(title, ''), ' ',
      COALESCE(namespace, ''), ' ',
      COALESCE(package_name, ''), ' ',
      COALESCE(category, ''), ' ',
      COALESCE(level_name, ''), ' ',
      COALESCE(context_str, ''), ' ',
      COALESCE(message, '')
    )) LIKE LOWER('%{{keyword_sql}}%')
  )
ORDER BY datetime ASC
LIMIT {{limit}}
