// Countries, their phone codes and how many digits a phone number has there.
// Row format:  ISO code | name | country code | digits after the country code ("10" or "8-10")
// "Digits" means the national number without the leading 0 people dial at home (Nigeria: 0801 234 5678 is 8012345678, 10 digits).
// Countries that share +1 (United States, Canada, the Caribbean) all use 10 digits.
// These are the normal mobile lengths; the list is the one place to change a rule.
const RAW = `AF|Afghanistan|+93|9
AL|Albania|+355|8-9
DZ|Algeria|+213|9
AS|American Samoa|+1|10
AD|Andorra|+376|6-9
AO|Angola|+244|9
AI|Anguilla|+1|10
AG|Antigua and Barbuda|+1|10
AR|Argentina|+54|10-11
AM|Armenia|+374|8
AW|Aruba|+297|7
AU|Australia|+61|9
AT|Austria|+43|10-11
AZ|Azerbaijan|+994|9
BS|Bahamas|+1|10
BH|Bahrain|+973|8
BD|Bangladesh|+880|10
BB|Barbados|+1|10
BY|Belarus|+375|9
BE|Belgium|+32|8-9
BZ|Belize|+501|7
BJ|Benin|+229|8-10
BM|Bermuda|+1|10
BT|Bhutan|+975|8
BO|Bolivia|+591|8
BA|Bosnia and Herzegovina|+387|8
BW|Botswana|+267|7-8
BR|Brazil|+55|10-11
VG|British Virgin Islands|+1|10
BN|Brunei|+673|7
BG|Bulgaria|+359|8-9
BF|Burkina Faso|+226|8
BI|Burundi|+257|8
KH|Cambodia|+855|8-9
CM|Cameroon|+237|9
CA|Canada|+1|10
CV|Cape Verde|+238|7
KY|Cayman Islands|+1|10
CF|Central African Republic|+236|8
TD|Chad|+235|8
CL|Chile|+56|9
CN|China|+86|10-11
CO|Colombia|+57|10
KM|Comoros|+269|7
CG|Congo|+242|9
CD|Congo (DR)|+243|9
CK|Cook Islands|+682|5
CR|Costa Rica|+506|8
CI|Côte d'Ivoire|+225|8-10
HR|Croatia|+385|8-9
CU|Cuba|+53|8
CW|Curaçao|+599|7-8
CY|Cyprus|+357|8
CZ|Czechia|+420|9
DK|Denmark|+45|8
DJ|Djibouti|+253|8
DM|Dominica|+1|10
DO|Dominican Republic|+1|10
EC|Ecuador|+593|9
EG|Egypt|+20|9-10
SV|El Salvador|+503|8
GQ|Equatorial Guinea|+240|9
ER|Eritrea|+291|7
EE|Estonia|+372|7-8
SZ|Eswatini|+268|8
ET|Ethiopia|+251|9
FK|Falkland Islands|+500|5
FO|Faroe Islands|+298|6
FJ|Fiji|+679|7
FI|Finland|+358|9-10
FR|France|+33|9
GF|French Guiana|+594|9
PF|French Polynesia|+689|8
GA|Gabon|+241|7-8
GM|Gambia|+220|7
GE|Georgia|+995|9
DE|Germany|+49|10-11
GH|Ghana|+233|9
GI|Gibraltar|+350|8
GR|Greece|+30|10
GL|Greenland|+299|6
GD|Grenada|+1|10
GP|Guadeloupe|+590|9
GU|Guam|+1|10
GT|Guatemala|+502|8
GG|Guernsey|+44|10
GN|Guinea|+224|9
GW|Guinea-Bissau|+245|7-9
GY|Guyana|+592|7
HT|Haiti|+509|8
HN|Honduras|+504|8
HK|Hong Kong|+852|8
HU|Hungary|+36|8-9
IS|Iceland|+354|7
IN|India|+91|10
ID|Indonesia|+62|9-12
IR|Iran|+98|10
IQ|Iraq|+964|10
IE|Ireland|+353|8-9
IM|Isle of Man|+44|10
IL|Israel|+972|8-9
IT|Italy|+39|9-10
JM|Jamaica|+1|10
JP|Japan|+81|9-10
JE|Jersey|+44|10
JO|Jordan|+962|8-9
KZ|Kazakhstan|+7|10
KE|Kenya|+254|9
KI|Kiribati|+686|5
XK|Kosovo|+383|8-9
KW|Kuwait|+965|8
KG|Kyrgyzstan|+996|9
LA|Laos|+856|8-10
LV|Latvia|+371|8
LB|Lebanon|+961|7-8
LS|Lesotho|+266|8
LR|Liberia|+231|7-8
LY|Libya|+218|9
LI|Liechtenstein|+423|7-9
LT|Lithuania|+370|8
LU|Luxembourg|+352|8-9
MO|Macao|+853|8
MG|Madagascar|+261|9
MW|Malawi|+265|7-9
MY|Malaysia|+60|9-10
MV|Maldives|+960|7
ML|Mali|+223|8
MT|Malta|+356|8
MH|Marshall Islands|+692|7
MQ|Martinique|+596|9
MR|Mauritania|+222|8
MU|Mauritius|+230|7-8
YT|Mayotte|+262|9
MX|Mexico|+52|10
FM|Micronesia|+691|7
MD|Moldova|+373|8
MC|Monaco|+377|8-9
MN|Mongolia|+976|8
ME|Montenegro|+382|8
MS|Montserrat|+1|10
MA|Morocco|+212|9
MZ|Mozambique|+258|9
MM|Myanmar|+95|8-10
NA|Namibia|+264|8-9
NR|Nauru|+674|7
NP|Nepal|+977|8-10
NL|Netherlands|+31|9
NC|New Caledonia|+687|6
NZ|New Zealand|+64|8-10
NI|Nicaragua|+505|8
NE|Niger|+227|8
NG|Nigeria|+234|10
NU|Niue|+683|4
KP|North Korea|+850|8-10
MK|North Macedonia|+389|8
MP|Northern Mariana Islands|+1|10
NO|Norway|+47|8
OM|Oman|+968|8
PK|Pakistan|+92|10
PW|Palau|+680|7
PS|Palestine|+970|8-9
PA|Panama|+507|7-8
PG|Papua New Guinea|+675|7-8
PY|Paraguay|+595|9
PE|Peru|+51|9
PH|Philippines|+63|10
PL|Poland|+48|9
PT|Portugal|+351|9
PR|Puerto Rico|+1|10
QA|Qatar|+974|8
RE|Réunion|+262|9
RO|Romania|+40|9
RU|Russia|+7|10
RW|Rwanda|+250|9
KN|Saint Kitts and Nevis|+1|10
LC|Saint Lucia|+1|10
MF|Saint Martin|+590|9
PM|Saint Pierre and Miquelon|+508|6
VC|Saint Vincent and the Grenadines|+1|10
WS|Samoa|+685|5-7
SM|San Marino|+378|6-10
ST|São Tomé and Príncipe|+239|7
SA|Saudi Arabia|+966|9
SN|Senegal|+221|9
RS|Serbia|+381|8-9
SC|Seychelles|+248|7
SL|Sierra Leone|+232|8
SG|Singapore|+65|8
SX|Sint Maarten|+1|10
SK|Slovakia|+421|9
SI|Slovenia|+386|8
SB|Solomon Islands|+677|5-7
SO|Somalia|+252|7-9
ZA|South Africa|+27|9
KR|South Korea|+82|9-10
SS|South Sudan|+211|9
ES|Spain|+34|9
LK|Sri Lanka|+94|9
SD|Sudan|+249|9
SR|Suriname|+597|6-7
SE|Sweden|+46|7-9
CH|Switzerland|+41|9
SY|Syria|+963|8-9
TW|Taiwan|+886|8-9
TJ|Tajikistan|+992|9
TZ|Tanzania|+255|9
TH|Thailand|+66|8-9
TL|Timor-Leste|+670|7-8
TG|Togo|+228|8
TK|Tokelau|+690|4
TO|Tonga|+676|5-7
TT|Trinidad and Tobago|+1|10
TN|Tunisia|+216|8
TR|Türkiye|+90|10
TM|Turkmenistan|+993|8
TC|Turks and Caicos Islands|+1|10
TV|Tuvalu|+688|5-6
UG|Uganda|+256|9
UA|Ukraine|+380|9
AE|United Arab Emirates|+971|8-9
GB|United Kingdom|+44|9-10
US|United States|+1|10
UY|Uruguay|+598|8
VI|US Virgin Islands|+1|10
UZ|Uzbekistan|+998|9
VU|Vanuatu|+678|5-7
VA|Vatican City|+379|6-10
VE|Venezuela|+58|10
VN|Vietnam|+84|9-10
WF|Wallis and Futuna|+681|6
YE|Yemen|+967|8-9
ZM|Zambia|+260|9
ZW|Zimbabwe|+263|9-10`;

const COUNTRIES = RAW.split('\n').map((line) => {
  const [iso, name, dial, len] = line.split('|');
  const [min, max] = len.split('-').map(Number);
  return { iso, name, dial, min, max: max ?? min };
});

const byIso = new Map(COUNTRIES.map((c) => [c.iso, c]));
const byName = new Map(COUNTRIES.map((c) => [c.name.toLowerCase(), c]));

// Accepts an ISO code ("NG") or the full name ("Nigeria"). Returns the country or undefined.
function findCountry(value) {
  const v = String(value || '').trim();
  return byIso.get(v.toUpperCase()) || byName.get(v.toLowerCase());
}

const rangeText = (c) => (c.min === c.max ? `${c.min} digits` : `${c.min} to ${c.max} digits`);

// Checks one phone number.
//  phone: "+234 8012345678" (the app always sends this form). Without a leading "+" the number is taken as a number
//         from `hint`'s country.
//  hint:  an ISO code or country name (the country picked next to the phone box). Used when the code is shared (+1, +44, +7).
// Returns { error } or { phone: "+234 8012345678", country }.
function checkPhone(phone, hint) {
  const raw = String(phone || '').trim();
  if (!/^\+?[0-9 ()\-.]{5,25}$/.test(raw)) return { error: 'Phone number can only have digits, spaces and + ( ) -.' };
  const digits = raw.replace(/\D/g, '');
  const hinted = findCountry(hint);

  let group; // every country that uses the country code we matched
  let national;
  if (raw.startsWith('+')) {
    // Longest matching country code wins (+1684 would be before +1, but the list only has +1 now).
    const dialDigits = (c) => c.dial.slice(1);
    const matches = COUNTRIES.filter((c) => digits.startsWith(dialDigits(c)));
    if (matches.length === 0) return { error: 'Start the phone number with a country code, like +234.' };
    const longest = Math.max(...matches.map((c) => c.dial.length));
    group = matches.filter((c) => c.dial.length === longest);
    if (hinted && hinted.dial.length === longest && group.some((c) => c.dial === hinted.dial)) group = [hinted];
    else if (hinted && !group.some((c) => c.dial === hinted.dial)) {
      return { error: `A ${hinted.name} number must start with ${hinted.dial}.` };
    }
    national = digits.slice(longest - 1);
  } else {
    if (!hinted) return { error: 'Start the phone number with a country code, like +234.' };
    group = [hinted];
    national = digits;
  }

  const c0 = group[0];
  const min = Math.min(...group.map((c) => c.min));
  const max = Math.max(...group.map((c) => c.max));
  // People type the 0 they dial at home (0801...). It is not part of the number abroad, so drop it when the number is too long.
  if (national.startsWith('0') && national.length > max) national = national.slice(1);
  if (national.length < min || national.length > max) {
    const name = group.length === 1 ? c0.name : 'That country';
    const need = min === max ? `${min} digits` : `${min} to ${max} digits`;
    return { error: `${name} phone numbers have ${need} after ${c0.dial}. You entered ${national.length}.` };
  }
  return { phone: `${c0.dial} ${national}`, country: group.length === 1 ? c0 : undefined };
}

module.exports = { COUNTRIES, findCountry, checkPhone, rangeText };
