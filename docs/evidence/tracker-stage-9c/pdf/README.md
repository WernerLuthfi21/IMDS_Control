# PDF comparison

The two report pairs use identical synthetic parts and the default model and PDF options. The standalone page used its pinned jsPDF 2.5.1 and AutoTable 3.8.2 scripts. The React route compiled the original drawing functions from the private HTML and supplied the typed shared-master read model. The React dependencies are bundled with the application.

| Report | Legacy | React | Page count in both files |
| --- | --- | --- | --- |
| Executive summary | [PDF](legacy-executive.pdf) | [PDF](react-executive.pdf) | 4 landscape A4 pages |
| Fixture Seals | [PDF](legacy-supplier.pdf) | [PDF](react-supplier.pdf) | 1 landscape A4 page |

Page dimensions were checked with pdfinfo. The text extracted with pdftotext -layout matched after removing the generated timestamp line and normalizing whitespace. This comparison covers the fixture's part data and pagination. Font rendering, emoji images and visual differences across PDF readers remain separate checks.
