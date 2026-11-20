# Country and city catalog

The bundled snapshot is derived from the [GeoNames Gazetteer](https://download.geonames.org/export/dump/readme.txt), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The source is GeoNames and its contributors. This project filters the data to populated places, adds Arabic labels for Saudi regions and selected cities, and consolidates two Unaizah entries. It uses GeoNames place IDs.

The November 20, 2026 snapshot combines `cities500.zip`, `SA.zip`, `countryInfo.txt` and `admin1CodesASCII.txt`. Worldwide coverage includes populated places in the GeoNames cities500 extract. The Saudi extract supplies additional places. The picker and lookups use this local catalog. Its dedicated directory is included in the API container build.

To rebuild, download those four files from the [GeoNames dump directory](https://download.geonames.org/export/dump/) into one folder, then run `python3 services/api/location-catalog/build-locations.py /path/to/downloads`. Commit the updated snapshot with the source date. Review changes to existing place IDs and labels before updating the snapshot.
