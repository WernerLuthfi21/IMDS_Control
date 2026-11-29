# Suppliers and Directory

Synthetic fixture comparison from the first Stage 9B implementation. The supplier screenshots compare the three visible suppliers in legacy and React. The Directory screenshots show the matching tab.

| View | Light | Dark |
| --- | --- | --- |
| Legacy Suppliers | [Light](legacy-suppliers-light.png) | [Dark](legacy-suppliers-dark.png) |
| React Suppliers | [Light](react-suppliers-light.png) | [Dark](react-suppliers-dark.png) |
| React Directory | [Light](react-directory-light.png) | [Dark](react-directory-dark.png) |

The Chromium suite checks alphabetical order against legacy, the Rejected filter, drawer contents and Escape focus return, directory contacts and matches, mobile overflow and exported JSON and XLSX values. Targeted tests also exercise duplicated source IDs in a mocked part operation and a contact edit followed by workbook import and JSON backup restoration. The backup preserves the manual edit flag.
