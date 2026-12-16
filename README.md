# Satkhira Water Governance Map (public viewer)

Static website. No server, no database, no account needed to run it.

## Files
| File | Purpose |
|---|---|
| `index.html`, `app.js`, `style.css` | The map |
| `config.js` | Titles, survey dates, correction contact, default radii, basemaps. Edit this, not the code |
| `data.js` | The map's data (sanitised). Regenerate for every update |
| `data.geojson` | Same data for ArcGIS Pro / QGIS |
| `settlements.js` | Settlement polygons traced from the LGED upazila map (delta-encoded coordinates) |
| `areas.js` | Area data: PWVA household survey aggregated to 500 m hexagons, unions and wards. No household-level data |
| `vendor/leaflet/` | Map library, stored locally so nothing depends on a CDN |
| `tools/build_data.py` | Builds `data.js` and `data.geojson` from a KoBo export |
| `tools/org_names.csv` | Short names for funders and implementers (Bangla and English spellings). Edit this to fix or hide a name |
| `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` | Blue water drop tab icon |

## What a tap does
Tap a facility: the popup shows its details, how many facilities of the same type sit within the radius, and the five nearest (status, union, distance). The circle is drawn, matching facilities are highlighted with lines, and everything else is dimmed.
There are two independent radii, both 0 to 1,500 m and 800 m by default (`nearbyRadius` and `rangeRadius` in config.js). The popup slider ("Nearby radius") sets the circle, lines and list for the tapped facility. The panel slider ("Range radius") sets the blue range shading. Moving one does not move the other.
"Same type" means the same technology. "Other" is split by its Type line, so a reservoir is only compared with reservoirs and a piped supply only with piped supplies.
"Siting Check" (side panel button) drops a draggable circle on empty ground, with a type picker in its popup. If no surveyed facility is within `surveyRadius` (config.js, default 1,500 m) a warning says the area may not be surveyed.
`surveyRadius` is a proxy. Replace it with the real upazila boundary polygon when you have one.

## Preview on your computer
Double-click `index.html`. The basemap needs internet. Or run `python3 -m http.server` in this folder and open http://localhost:8000.

## Publish (pick one, all free)
1. **Netlify Drop** (fastest): go to app.netlify.com/drop and drag this whole folder onto the page. You get a link at once. Create the account under an organisational email, not a personal one.
2. **Cloudflare Pages**: Workers & Pages, Create, Upload assets, upload the folder.
3. **GitHub Pages**: create a repository under an organisation account, upload the files, Settings, Pages, deploy from the main branch.

Use a custom domain held by an institution if you can. The map then outlives any one person's login.

## Update the data
`python3 tools/build_data.py <kobo_export.xlsx> .` then re-upload `data.js` and `data.geojson`. Fields written: ID (derived from the site code), technology, status, union, build month and year, water source, output (L/day), users, supported by, implemented by, O&M model, water observed at visit, coordinates. Caretaker name and phone, cost, photos, enumerator and notes are never copied. Funder and implementer names ARE public in `data.js` and `data.geojson`.
Reservoirs and "Other" technologies are shown as "Other" with a Type line. Type wording for "Other" rows comes from `OTHER_TYPE` in `tools/build_data.py` (for example "পাইপ লাইন" becomes "Piped water supply"); a new wording is printed so you can add it.
A rainwater harvesting facility's source water is always set to Rainwater, whatever was entered in the survey; the script lists any it corrected.
The script skips rows whose technology it cannot map and prints them.

## Assumptions to confirm before launch
- Ranges and nearby counts are straight-line, not path-based.
- Organisation short names (including English forms of Bangla names) were written by Claude. Review `tools/org_names.csv`.
- Basemaps: OpenStreetMap standard tiles suit low traffic (see their tile usage policy). The satellite option uses Esri World Imagery: check Esri's terms for your use. If traffic grows, switch to a provider with a key by editing `basemaps` in `config.js`.
- Distances are straight-line and the counts show what was surveyed, not demand or population. Keep the neutral wording.
- `contact` in `config.js` is empty, so the correction line is hidden. Add an address before launch.

## Area data (PWVA)
Source: PWVA household survey of Assasuni (GO4IMPact, WaterAid Bangladesh with Union Parishads), 76,888 households. Only aggregates are published.
- Identifiers (names, father's or husband's names, phone numbers, household codes), religion, ethnicity and income were removed before any processing. The raw file must never be committed.
- Locations: 64,973 households kept as recorded; 11,217 moved to the median of reliable households in their village (10,180) or ward (1,037), because they sat in stacks of more than 10 at one coordinate or more than 150 m outside their own union; 698 dropped (693 more than 2 km outside the upazila, 5 without a union or ward).
- Hexagons are 500 m across (flat to flat). Hexagons with fewer than 10 households are hidden (327 hexagons, 1,245 households). Published: 795 hexagons, 76,190 households, 301,672 people.
- "Water on premises and available" is the PWVA ladder's top rung: an improved source on premises and available when needed. Water quality was not tested, so it is weaker than the JMP "safely managed" definition.
- Union boundaries were traced from the LGED Upazila Map, Assasuni (GeoPDF, Lambert Conformal Conic on the Everest Bangladesh datum) and shifted to WGS 84 (Gulshan 303 parameters, a 287 m move). 92.7% of households fall inside the union their record names. The LGED map is marked for LGED's internal use.
- Ward boundaries are not available, so ward figures appear in each union's table, not as shapes.

### Default view and symbology
- Opens with union boundaries on and hexagons shaded by **PWVA vulnerability (%)**: each hexagon takes the colour of the cluster most of its households are in, and union labels show that cluster's share. "Show range of" defaults to Off, so facility range shading does not cover the hexagons.
- **PWVA vulnerability score** follows the PWVA Guideline: household impact and capacity percentages become 0–4 scores (Table 3), and the score is impact minus capacity. Each area (hexagon, ward, union, upazila) is scored the same way from the average impact and average capacity of its households, so every score matches an Annex 2 matrix cell, whose narrative shows in the popup. A single "PWVA vulnerability (%)" layer shows the five Table 4 clusters. Clusters: Very Low (−3 to −4), Low (−1 to −2), Moderate (0), High (+1 to +2), Very High (+3 to +4), each in its Annex 2 colour. Popups also count households at each level. The rule reproduces the PWVA scores of all but 10 of 76,888 households; those 10 sit exactly on a .5 boundary.
- Colour rule: the vulnerability score uses the PWVA Annex 2 colours (green = low, red = high). **Drinking water status (%)** uses the PWVA ladder step names (the JMP terms) with a blue-to-orange scheme; each hexagon shows the step most of its households are on and union labels show that step's share, and meanings are PWVA definitions (Guideline C-2.1): the top step is labelled "On premises (PWVA)" rather than JMP's "Safely managed", because PWVA counts an improved source in the yard that the household says is available when needed, without testing water quality. Popups add how many of those households still had a water shortage last year (19.6% upazila-wide, 26,640 households). Other count and share layers: yellow to dark red means worse; blue means composition or population.
- Class breaks are fixed, not quintiles, so a colour means the same number everywhere: counts 1-4, 5-14, 15-39, 40-99, 100+; shares under 10%, 10-24%, 25-49%, 50-74%, 75%+. Counts are the default because every hexagon has the same area; shares can mislead where a hexagon holds few households.
- The area key floats at top right and can be collapsed; it changes with the "Shade by" choice. The Technology and Status filters stay in the left panel. On phones the floating key hides while a popup is open.
- Settlements (pink outlines, tick "Show settlements") are the settlement polygons of the LGED Upazila Map, 844 shapes clipped to the upazila and simplified to about 2 m, drawn above the hexagons so both stay readable. They use the same georeferencing as the union outlines (settlements.js, 151 KB). LGED gave permission to use the map; the acknowledgement is in About this map and under the area key caption.
