// Nigerian states, the FCT and all 774 Local Government Areas, plus common city and area aliases.
// LGA names follow the First Schedule of the 1999 Constitution (public record).
// City and neighbourhood aliases below are hand-written for oBuy.
// SHARED FILE: an identical copy lives in backend/src/shared and frontend/src/shared.
// Edit both together; a backend test fails if they drift apart.

export const NIGERIA_STATES = [
  {
    name: "Abia",
    label: "Abia",
    capital: "Umuahia",
    capitalLga: "Umuahia North",
    coordinates: [7.4896, 5.532],
    lgas: ["Aba North", "Aba South", "Arochukwu", "Bende", "Ikwuano", "Isiala Ngwa North", "Isiala Ngwa South", "Isuikwuato", "Obi Ngwa", "Ohafia", "Osisioma Ngwa", "Ugwunagbo", "Ukwa East", "Ukwa West", "Umuahia North", "Umuahia South", "Umu Nneochi"],
  },
  {
    name: "Adamawa",
    label: "Adamawa",
    capital: "Yola",
    capitalLga: "Yola North",
    coordinates: [12.4954, 9.2035],
    lgas: ["Demsa", "Fufore", "Ganye", "Girei", "Gombi", "Guyuk", "Hong", "Jada", "Lamurde", "Madagali", "Maiha", "Mayo-Belwa", "Michika", "Mubi North", "Mubi South", "Numan", "Shelleng", "Song", "Toungo", "Yola North", "Yola South"],
  },
  {
    name: "Akwa Ibom",
    label: "Akwa Ibom",
    capital: "Uyo",
    capitalLga: "Uyo",
    coordinates: [7.9128, 5.0377],
    lgas: ["Abak", "Eastern Obolo", "Eket", "Esit Eket", "Essien Udim", "Etim Ekpo", "Etinan", "Ibeno", "Ibesikpo Asutan", "Ibiono Ibom", "Ika", "Ikono", "Ikot Abasi", "Ikot Ekpene", "Ini", "Itu", "Mbo", "Mkpat Enin", "Nsit Atai", "Nsit Ibom", "Nsit Ubium", "Obot Akara", "Okobo", "Onna", "Oron", "Oruk Anam", "Udung Uko", "Ukanafun", "Uruan", "Urue-Offong/Oruko", "Uyo"],
  },
  {
    name: "Anambra",
    label: "Anambra",
    capital: "Awka",
    capitalLga: "Awka South",
    coordinates: [7.071, 6.2104],
    lgas: ["Aguata", "Anambra East", "Anambra West", "Anaocha", "Awka North", "Awka South", "Ayamelum", "Dunukofia", "Ekwusigo", "Idemili North", "Idemili South", "Ihiala", "Njikoka", "Nnewi North", "Nnewi South", "Ogbaru", "Onitsha North", "Onitsha South", "Orumba North", "Orumba South", "Oyi"],
  },
  {
    name: "Bauchi",
    label: "Bauchi",
    capital: "Bauchi",
    capitalLga: "Bauchi",
    coordinates: [9.8442, 10.3158],
    lgas: ["Alkaleri", "Bauchi", "Bogoro", "Damban", "Darazo", "Dass", "Gamawa", "Ganjuwa", "Giade", "Itas/Gadau", "Jama'are", "Katagum", "Kirfi", "Misau", "Ningi", "Shira", "Tafawa Balewa", "Toro", "Warji", "Zaki"],
  },
  {
    name: "Bayelsa",
    label: "Bayelsa",
    capital: "Yenagoa",
    capitalLga: "Yenagoa",
    coordinates: [6.2676, 4.9267],
    lgas: ["Brass", "Ekeremor", "Kolokuma/Opokuma", "Nembe", "Ogbia", "Sagbama", "Southern Ijaw", "Yenagoa"],
  },
  {
    name: "Benue",
    label: "Benue",
    capital: "Makurdi",
    capitalLga: "Makurdi",
    coordinates: [8.5391, 7.7322],
    lgas: ["Ado", "Agatu", "Apa", "Buruku", "Gboko", "Guma", "Gwer East", "Gwer West", "Katsina-Ala", "Konshisha", "Kwande", "Logo", "Makurdi", "Obi", "Ogbadibo", "Ohimini", "Oju", "Okpokwu", "Otukpo", "Tarka", "Ukum", "Ushongo", "Vandeikya"],
  },
  {
    name: "Borno",
    label: "Borno",
    capital: "Maiduguri",
    capitalLga: "Maiduguri",
    coordinates: [13.151, 11.8311],
    lgas: ["Abadam", "Askira/Uba", "Bama", "Bayo", "Biu", "Chibok", "Damboa", "Dikwa", "Gubio", "Guzamala", "Gwoza", "Hawul", "Jere", "Kaga", "Kala/Balge", "Konduga", "Kukawa", "Kwaya Kusar", "Mafa", "Magumeri", "Maiduguri", "Marte", "Mobbar", "Monguno", "Ngala", "Nganzai", "Shani"],
  },
  {
    name: "Cross River",
    label: "Cross River",
    capital: "Calabar",
    capitalLga: "Calabar Municipal",
    coordinates: [8.3417, 4.9757],
    lgas: ["Abi", "Akamkpa", "Akpabuyo", "Bakassi", "Bekwarra", "Biase", "Boki", "Calabar Municipal", "Calabar South", "Etung", "Ikom", "Obanliku", "Obubra", "Obudu", "Odukpani", "Ogoja", "Yakurr", "Yala"],
  },
  {
    name: "Delta",
    label: "Delta",
    capital: "Asaba",
    capitalLga: "Oshimili South",
    coordinates: [6.7333, 6.1981],
    lgas: ["Aniocha North", "Aniocha South", "Bomadi", "Burutu", "Ethiope East", "Ethiope West", "Ika North East", "Ika South", "Isoko North", "Isoko South", "Ndokwa East", "Ndokwa West", "Okpe", "Oshimili North", "Oshimili South", "Patani", "Sapele", "Udu", "Ughelli North", "Ughelli South", "Ukwuani", "Uvwie", "Warri North", "Warri South", "Warri South West"],
  },
  {
    name: "Ebonyi",
    label: "Ebonyi",
    capital: "Abakaliki",
    capitalLga: "Abakaliki",
    coordinates: [8.1137, 6.3249],
    lgas: ["Abakaliki", "Afikpo North", "Edda", "Ebonyi", "Ezza North", "Ezza South", "Ikwo", "Ishielu", "Ivo", "Izzi", "Ohaozara", "Ohaukwu", "Onicha"],
  },
  {
    name: "Edo",
    label: "Edo",
    capital: "Benin City",
    capitalLga: "Oredo",
    coordinates: [5.6145, 6.335],
    lgas: ["Akoko-Edo", "Egor", "Esan Central", "Esan North-East", "Esan South-East", "Esan West", "Etsako Central", "Etsako East", "Etsako West", "Igueben", "Ikpoba Okha", "Orhionmwon", "Oredo", "Ovia North-East", "Ovia South-West", "Owan East", "Owan West", "Uhunmwonde"],
  },
  {
    name: "Ekiti",
    label: "Ekiti",
    capital: "Ado Ekiti",
    capitalLga: "Ado Ekiti",
    coordinates: [5.221, 7.6211],
    lgas: ["Ado Ekiti", "Efon", "Ekiti East", "Ekiti South-West", "Ekiti West", "Emure", "Gbonyin", "Ido Osi", "Ijero", "Ikere", "Ikole", "Ilejemeje", "Irepodun/Ifelodun", "Ise/Orun", "Moba", "Oye"],
  },
  {
    name: "Enugu",
    label: "Enugu",
    capital: "Enugu",
    capitalLga: "Enugu North",
    coordinates: [7.4951, 6.4584],
    lgas: ["Aninri", "Awgu", "Enugu East", "Enugu North", "Enugu South", "Ezeagu", "Igbo Etiti", "Igbo Eze North", "Igbo Eze South", "Isi Uzo", "Nkanu East", "Nkanu West", "Nsukka", "Oji River", "Udenu", "Udi", "Uzo-Uwani"],
  },
  {
    name: "FCT",
    label: "FCT Abuja",
    capital: "Abuja",
    capitalLga: "Abuja Municipal Area Council",
    coordinates: [7.4951, 9.0579],
    lgas: ["Abaji", "Abuja Municipal Area Council", "Bwari", "Gwagwalada", "Kuje", "Kwali"],
  },
  {
    name: "Gombe",
    label: "Gombe",
    capital: "Gombe",
    capitalLga: "Gombe",
    coordinates: [11.1673, 10.2897],
    lgas: ["Akko", "Balanga", "Billiri", "Dukku", "Funakaye", "Gombe", "Kaltungo", "Kwami", "Nafada", "Shongom", "Yamaltu/Deba"],
  },
  {
    name: "Imo",
    label: "Imo",
    capital: "Owerri",
    capitalLga: "Owerri Municipal",
    coordinates: [7.0352, 5.4836],
    lgas: ["Aboh Mbaise", "Ahiazu Mbaise", "Ehime Mbano", "Ezinihitte", "Ideato North", "Ideato South", "Ihitte/Uboma", "Ikeduru", "Isiala Mbano", "Isu", "Mbaitoli", "Ngor Okpala", "Njaba", "Nkwerre", "Nwangele", "Obowo", "Oguta", "Ohaji/Egbema", "Okigwe", "Onuimo", "Orlu", "Orsu", "Oru East", "Oru West", "Owerri Municipal", "Owerri North", "Owerri West"],
  },
  {
    name: "Jigawa",
    label: "Jigawa",
    capital: "Dutse",
    capitalLga: "Dutse",
    coordinates: [9.3399, 11.7562],
    lgas: ["Auyo", "Babura", "Biriniwa", "Birnin Kudu", "Buji", "Dutse", "Gagarawa", "Garki", "Gumel", "Guri", "Gwaram", "Gwiwa", "Hadejia", "Jahun", "Kafin Hausa", "Kaugama", "Kazaure", "Kiri Kasama", "Kiyawa", "Maigatari", "Malam Madori", "Miga", "Ringim", "Roni", "Sule Tankarkar", "Taura", "Yankwashi"],
  },
  {
    name: "Kaduna",
    label: "Kaduna",
    capital: "Kaduna",
    capitalLga: "Kaduna North",
    coordinates: [7.4383, 10.5105],
    lgas: ["Birnin Gwari", "Chikun", "Giwa", "Igabi", "Ikara", "Jaba", "Jema'a", "Kachia", "Kaduna North", "Kaduna South", "Kagarko", "Kajuru", "Kaura", "Kauru", "Kubau", "Kudan", "Lere", "Makarfi", "Sabon Gari", "Sanga", "Soba", "Zangon Kataf", "Zaria"],
  },
  {
    name: "Kano",
    label: "Kano",
    capital: "Kano",
    capitalLga: "Kano Municipal",
    coordinates: [8.5167, 12.0022],
    lgas: ["Ajingi", "Albasu", "Bagwai", "Bebeji", "Bichi", "Bunkure", "Dala", "Dambatta", "Dawakin Kudu", "Dawakin Tofa", "Doguwa", "Fagge", "Gabasawa", "Garko", "Garun Mallam", "Gaya", "Gezawa", "Gwale", "Gwarzo", "Kabo", "Kano Municipal", "Karaye", "Kibiya", "Kiru", "Kumbotso", "Kunchi", "Kura", "Madobi", "Makoda", "Minjibir", "Nasarawa", "Rano", "Rimin Gado", "Rogo", "Shanono", "Sumaila", "Takai", "Tarauni", "Tofa", "Tsanyawa", "Tudun Wada", "Ungogo", "Warawa", "Wudil"],
  },
  {
    name: "Katsina",
    label: "Katsina",
    capital: "Katsina",
    capitalLga: "Katsina",
    coordinates: [7.6006, 12.9908],
    lgas: ["Bakori", "Batagarawa", "Batsari", "Baure", "Bindawa", "Charanchi", "Dandume", "Danja", "Dan Musa", "Daura", "Dutsi", "Dutsin Ma", "Faskari", "Funtua", "Ingawa", "Jibia", "Kafur", "Kaita", "Kankara", "Kankia", "Katsina", "Kurfi", "Kusada", "Mai'Adua", "Malumfashi", "Mani", "Mashi", "Matazu", "Musawa", "Rimi", "Sabuwa", "Safana", "Sandamu", "Zango"],
  },
  {
    name: "Kebbi",
    label: "Kebbi",
    capital: "Birnin Kebbi",
    capitalLga: "Birnin Kebbi",
    coordinates: [4.1975, 12.4539],
    lgas: ["Aleiro", "Arewa Dandi", "Argungu", "Augie", "Bagudo", "Birnin Kebbi", "Bunza", "Dandi", "Fakai", "Gwandu", "Jega", "Kalgo", "Koko/Besse", "Maiyama", "Ngaski", "Sakaba", "Shanga", "Suru", "Wasagu/Danko", "Yauri", "Zuru"],
  },
  {
    name: "Kogi",
    label: "Kogi",
    capital: "Lokoja",
    capitalLga: "Lokoja",
    coordinates: [6.7333, 7.8023],
    lgas: ["Adavi", "Ajaokuta", "Ankpa", "Bassa", "Dekina", "Ibaji", "Idah", "Igalamela-Odolu", "Ijumu", "Kabba/Bunu", "Kogi", "Lokoja", "Mopa-Muro", "Ofu", "Ogori/Magongo", "Okehi", "Okene", "Olamaboro", "Omala", "Yagba East", "Yagba West"],
  },
  {
    name: "Kwara",
    label: "Kwara",
    capital: "Ilorin",
    capitalLga: "Ilorin West",
    coordinates: [4.5418, 8.4966],
    lgas: ["Asa", "Baruten", "Edu", "Ekiti", "Ifelodun", "Ilorin East", "Ilorin South", "Ilorin West", "Irepodun", "Isin", "Kaiama", "Moro", "Offa", "Oke Ero", "Oyun", "Pategi"],
  },
  {
    name: "Lagos",
    label: "Lagos",
    capital: "Ikeja",
    capitalLga: "Ikeja",
    coordinates: [3.3792, 6.5244],
    lgas: ["Agege", "Ajeromi-Ifelodun", "Alimosho", "Amuwo-Odofin", "Apapa", "Badagry", "Epe", "Eti Osa", "Ibeju-Lekki", "Ifako-Ijaiye", "Ikeja", "Ikorodu", "Kosofe", "Lagos Island", "Lagos Mainland", "Mushin", "Ojo", "Oshodi-Isolo", "Shomolu", "Surulere"],
  },
  {
    name: "Nasarawa",
    label: "Nasarawa",
    capital: "Lafia",
    capitalLga: "Lafia",
    coordinates: [8.5167, 8.4939],
    lgas: ["Akwanga", "Awe", "Doma", "Karu", "Keana", "Keffi", "Kokona", "Lafia", "Nasarawa", "Nasarawa Eggon", "Obi", "Toto", "Wamba"],
  },
  {
    name: "Niger",
    label: "Niger",
    capital: "Minna",
    capitalLga: "Chanchaga",
    coordinates: [6.5569, 9.6139],
    lgas: ["Agaie", "Agwara", "Bida", "Borgu", "Bosso", "Chanchaga", "Edati", "Gbako", "Gurara", "Katcha", "Kontagora", "Lapai", "Lavun", "Magama", "Mariga", "Mashegu", "Mokwa", "Munya", "Paikoro", "Rafi", "Rijau", "Shiroro", "Suleja", "Tafa", "Wushishi"],
  },
  {
    name: "Ogun",
    label: "Ogun",
    capital: "Abeokuta",
    capitalLga: "Abeokuta South",
    coordinates: [3.3515, 7.1475],
    lgas: ["Abeokuta North", "Abeokuta South", "Ado-Odo/Ota", "Ewekoro", "Ifo", "Ijebu East", "Ijebu North", "Ijebu North East", "Ijebu Ode", "Ikenne", "Imeko Afon", "Ipokia", "Obafemi Owode", "Odeda", "Odogbolu", "Ogun Waterside", "Remo North", "Sagamu", "Yewa North", "Yewa South"],
  },
  {
    name: "Ondo",
    label: "Ondo",
    capital: "Akure",
    capitalLga: "Akure South",
    coordinates: [5.195, 7.2571],
    lgas: ["Akoko North-East", "Akoko North-West", "Akoko South-East", "Akoko South-West", "Akure North", "Akure South", "Ese Odo", "Idanre", "Ifedore", "Ilaje", "Ile Oluji/Okeigbo", "Irele", "Odigbo", "Okitipupa", "Ondo East", "Ondo West", "Ose", "Owo"],
  },
  {
    name: "Osun",
    label: "Osun",
    capital: "Osogbo",
    capitalLga: "Osogbo",
    coordinates: [4.5624, 7.7827],
    lgas: ["Aiyedaade", "Aiyedire", "Atakunmosa East", "Atakunmosa West", "Boluwaduro", "Boripe", "Ede North", "Ede South", "Egbedore", "Ejigbo", "Ife Central", "Ife East", "Ife North", "Ife South", "Ifedayo", "Ifelodun", "Ila", "Ilesa East", "Ilesa West", "Irepodun", "Irewole", "Isokan", "Iwo", "Obokun", "Odo Otin", "Ola Oluwa", "Olorunda", "Oriade", "Orolu", "Osogbo"],
  },
  {
    name: "Oyo",
    label: "Oyo",
    capital: "Ibadan",
    capitalLga: "Ibadan North",
    coordinates: [3.947, 7.3775],
    lgas: ["Afijio", "Akinyele", "Atiba", "Atisbo", "Egbeda", "Ibadan North", "Ibadan North-East", "Ibadan North-West", "Ibadan South-East", "Ibadan South-West", "Ibarapa Central", "Ibarapa East", "Ibarapa North", "Ido", "Irepo", "Iseyin", "Itesiwaju", "Iwajowa", "Kajola", "Lagelu", "Ogbomosho North", "Ogbomosho South", "Ogo Oluwa", "Olorunsogo", "Oluyole", "Ona Ara", "Orelope", "Ori Ire", "Oyo East", "Oyo West", "Saki East", "Saki West", "Surulere"],
  },
  {
    name: "Plateau",
    label: "Plateau",
    capital: "Jos",
    capitalLga: "Jos North",
    coordinates: [8.8583, 9.8965],
    lgas: ["Barkin Ladi", "Bassa", "Bokkos", "Jos East", "Jos North", "Jos South", "Kanam", "Kanke", "Langtang North", "Langtang South", "Mangu", "Mikang", "Pankshin", "Qua'an Pan", "Riyom", "Shendam", "Wase"],
  },
  {
    name: "Rivers",
    label: "Rivers",
    capital: "Port Harcourt",
    capitalLga: "Port Harcourt",
    coordinates: [7.0134, 4.8156],
    lgas: ["Abua/Odual", "Ahoada East", "Ahoada West", "Akuku-Toru", "Andoni", "Asari-Toru", "Bonny", "Degema", "Eleme", "Emohua", "Etche", "Gokana", "Ikwerre", "Khana", "Obio/Akpor", "Ogba/Egbema/Ndoni", "Ogu/Bolo", "Okrika", "Omuma", "Opobo/Nkoro", "Oyigbo", "Port Harcourt", "Tai"],
  },
  {
    name: "Sokoto",
    label: "Sokoto",
    capital: "Sokoto",
    capitalLga: "Sokoto North",
    coordinates: [5.2476, 13.0059],
    lgas: ["Binji", "Bodinga", "Dange Shuni", "Gada", "Goronyo", "Gudu", "Gwadabawa", "Illela", "Isa", "Kebbe", "Kware", "Rabah", "Sabon Birni", "Shagari", "Silame", "Sokoto North", "Sokoto South", "Tambuwal", "Tangaza", "Tureta", "Wamako", "Wurno", "Yabo"],
  },
  {
    name: "Taraba",
    label: "Taraba",
    capital: "Jalingo",
    capitalLga: "Jalingo",
    coordinates: [11.3596, 8.8937],
    lgas: ["Ardo Kola", "Bali", "Donga", "Gashaka", "Gassol", "Ibi", "Jalingo", "Karim Lamido", "Kurmi", "Lau", "Sardauna", "Takum", "Ussa", "Wukari", "Yorro", "Zing"],
  },
  {
    name: "Yobe",
    label: "Yobe",
    capital: "Damaturu",
    capitalLga: "Damaturu",
    coordinates: [11.9608, 11.747],
    lgas: ["Bade", "Bursari", "Damaturu", "Fika", "Fune", "Geidam", "Gujba", "Gulani", "Jakusko", "Karasuwa", "Machina", "Nangere", "Nguru", "Potiskum", "Tarmuwa", "Yunusari", "Yusufari"],
  },
  {
    name: "Zamfara",
    label: "Zamfara",
    capital: "Gusau",
    capitalLga: "Gusau",
    coordinates: [6.6641, 12.1704],
    lgas: ["Anka", "Bakura", "Birnin Magaji/Kiyaw", "Bukkuyum", "Bungudu", "Gummi", "Gusau", "Kaura Namoda", "Maradun", "Maru", "Shinkafi", "Talata Mafara", "Tsafe", "Zurmi"],
  },
];
// Alternate spellings people type for a state name
const STATE_NAME_ALIASES = {
  abuja: 'FCT',
  fct: 'FCT',
  'fct abuja': 'FCT',
  'abuja fct': 'FCT',
  'federal capital territory': 'FCT',
  nassarawa: 'Nasarawa',
  'akwa-ibom': 'Akwa Ibom',
  akwaibom: 'Akwa Ibom',
  'cross-river': 'Cross River',
  crossriver: 'Cross River',
  'lagos state': 'Lagos',
};

// Cities, towns and popular neighbourhoods mapped to [state, LGA].
// Keys are lowercase with single spaces. Ambiguous names (for example "Sango" or "GRA") are left out on purpose.
export const AREA_ALIASES = {
  // Lagos
  lagos: ['Lagos', null],
  ikeja: ['Lagos', 'Ikeja'],
  'computer village': ['Lagos', 'Ikeja'],
  ogba: ['Lagos', 'Ikeja'],
  maryland: ['Lagos', 'Ikeja'],
  lekki: ['Lagos', 'Eti Osa'],
  ajah: ['Lagos', 'Eti Osa'],
  ikoyi: ['Lagos', 'Eti Osa'],
  'victoria island': ['Lagos', 'Eti Osa'],
  vi: ['Lagos', 'Eti Osa'],
  sangotedo: ['Lagos', 'Eti Osa'],
  chevron: ['Lagos', 'Eti Osa'],
  ikota: ['Lagos', 'Eti Osa'],
  yaba: ['Lagos', 'Lagos Mainland'],
  'ebute metta': ['Lagos', 'Lagos Mainland'],
  surulere: ['Lagos', 'Surulere'],
  alaba: ['Lagos', 'Ojo'],
  'alaba international': ['Lagos', 'Ojo'],
  ojo: ['Lagos', 'Ojo'],
  festac: ['Lagos', 'Amuwo-Odofin'],
  'trade fair': ['Lagos', 'Amuwo-Odofin'],
  ojota: ['Lagos', 'Kosofe'],
  ketu: ['Lagos', 'Kosofe'],
  magodo: ['Lagos', 'Kosofe'],
  ogudu: ['Lagos', 'Kosofe'],
  gbagada: ['Lagos', 'Kosofe'],
  ikorodu: ['Lagos', 'Ikorodu'],
  egbeda: ['Lagos', 'Alimosho'],
  ikotun: ['Lagos', 'Alimosho'],
  ipaja: ['Lagos', 'Alimosho'],
  igando: ['Lagos', 'Alimosho'],
  oshodi: ['Lagos', 'Oshodi-Isolo'],
  isolo: ['Lagos', 'Oshodi-Isolo'],
  okota: ['Lagos', 'Oshodi-Isolo'],
  ajegunle: ['Lagos', 'Ajeromi-Ifelodun'],
  apapa: ['Lagos', 'Apapa'],
  badagry: ['Lagos', 'Badagry'],
  epe: ['Lagos', 'Epe'],
  agege: ['Lagos', 'Agege'],
  mushin: ['Lagos', 'Mushin'],
  ilupeju: ['Lagos', 'Mushin'],
  idumota: ['Lagos', 'Lagos Island'],
  obalende: ['Lagos', 'Lagos Island'],
  'lagos island': ['Lagos', 'Lagos Island'],
  shomolu: ['Lagos', 'Shomolu'],
  somolu: ['Lagos', 'Shomolu'],
  bariga: ['Lagos', 'Shomolu'],
  'ibeju lekki': ['Lagos', 'Ibeju-Lekki'],
  // FCT
  abuja: ['FCT', 'Abuja Municipal Area Council'],
  garki: ['FCT', 'Abuja Municipal Area Council'],
  wuse: ['FCT', 'Abuja Municipal Area Council'],
  maitama: ['FCT', 'Abuja Municipal Area Council'],
  asokoro: ['FCT', 'Abuja Municipal Area Council'],
  gwarinpa: ['FCT', 'Abuja Municipal Area Council'],
  jabi: ['FCT', 'Abuja Municipal Area Council'],
  utako: ['FCT', 'Abuja Municipal Area Council'],
  lugbe: ['FCT', 'Abuja Municipal Area Council'],
  nyanya: ['FCT', 'Abuja Municipal Area Council'],
  apo: ['FCT', 'Abuja Municipal Area Council'],
  lokogoma: ['FCT', 'Abuja Municipal Area Council'],
  'life camp': ['FCT', 'Abuja Municipal Area Council'],
  kubwa: ['FCT', 'Bwari'],
  bwari: ['FCT', 'Bwari'],
  gwagwalada: ['FCT', 'Gwagwalada'],
  kuje: ['FCT', 'Kuje'],
  // Edo
  benin: ['Edo', 'Oredo'],
  'benin city': ['Edo', 'Oredo'],
  ugbowo: ['Edo', 'Egor'],
  uselu: ['Edo', 'Egor'],
  'ikpoba hill': ['Edo', 'Ikpoba Okha'],
  ekpoma: ['Edo', 'Esan West'],
  uromi: ['Edo', 'Esan North-East'],
  irrua: ['Edo', 'Esan Central'],
  ubiaja: ['Edo', 'Esan South-East'],
  auchi: ['Edo', 'Etsako West'],
  igarra: ['Edo', 'Akoko-Edo'],
  okada: ['Edo', 'Ovia North-East'],
  afuze: ['Edo', 'Owan East'],
  // Delta
  abraka: ['Delta', 'Ethiope East'],
  eku: ['Delta', 'Ethiope East'],
  oghara: ['Delta', 'Ethiope West'],
  warri: ['Delta', 'Warri South'],
  effurun: ['Delta', 'Uvwie'],
  ekpan: ['Delta', 'Uvwie'],
  asaba: ['Delta', 'Oshimili South'],
  ibusa: ['Delta', 'Oshimili North'],
  okpanam: ['Delta', 'Oshimili North'],
  sapele: ['Delta', 'Sapele'],
  ughelli: ['Delta', 'Ughelli North'],
  agbor: ['Delta', 'Ika South'],
  oleh: ['Delta', 'Isoko South'],
  ozoro: ['Delta', 'Isoko North'],
  kwale: ['Delta', 'Ndokwa West'],
  obiaruku: ['Delta', 'Ukwuani'],
  'ogwashi uku': ['Delta', 'Aniocha South'],
  'issele uku': ['Delta', 'Aniocha North'],
  'otor udu': ['Delta', 'Udu'],
  orerokpe: ['Delta', 'Okpe'],
  // Rivers
  'port harcourt': ['Rivers', 'Port Harcourt'],
  ph: ['Rivers', 'Port Harcourt'],
  'trans amadi': ['Rivers', 'Port Harcourt'],
  'd line': ['Rivers', 'Port Harcourt'],
  rumuokoro: ['Rivers', 'Obio/Akpor'],
  rumuola: ['Rivers', 'Obio/Akpor'],
  choba: ['Rivers', 'Obio/Akpor'],
  elelenwo: ['Rivers', 'Obio/Akpor'],
  aluu: ['Rivers', 'Ikwerre'],
  isiokpo: ['Rivers', 'Ikwerre'],
  eleme: ['Rivers', 'Eleme'],
  oyigbo: ['Rivers', 'Oyigbo'],
  bonny: ['Rivers', 'Bonny'],
  ahoada: ['Rivers', 'Ahoada East'],
  omoku: ['Rivers', 'Ogba/Egbema/Ndoni'],
  bori: ['Rivers', 'Khana'],
  okrika: ['Rivers', 'Okrika'],
  // Oyo
  ibadan: ['Oyo', 'Ibadan North'],
  bodija: ['Oyo', 'Ibadan North'],
  dugbe: ['Oyo', 'Ibadan South-West'],
  'ring road': ['Oyo', 'Ibadan South-West'],
  moniya: ['Oyo', 'Akinyele'],
  ojoo: ['Oyo', 'Akinyele'],
  ogbomosho: ['Oyo', 'Ogbomosho North'],
  ogbomoso: ['Oyo', 'Ogbomosho North'],
  oyo: ['Oyo', 'Oyo West'],
  iseyin: ['Oyo', 'Iseyin'],
  saki: ['Oyo', 'Saki West'],
  // Ogun
  abeokuta: ['Ogun', 'Abeokuta South'],
  ota: ['Ogun', 'Ado-Odo/Ota'],
  'sango ota': ['Ogun', 'Ado-Odo/Ota'],
  agbara: ['Ogun', 'Ado-Odo/Ota'],
  sagamu: ['Ogun', 'Sagamu'],
  shagamu: ['Ogun', 'Sagamu'],
  'ijebu ode': ['Ogun', 'Ijebu Ode'],
  ifo: ['Ogun', 'Ifo'],
  mowe: ['Ogun', 'Obafemi Owode'],
  ibafo: ['Ogun', 'Obafemi Owode'],
  ilaro: ['Ogun', 'Yewa South'],
  // South East
  enugu: ['Enugu', 'Enugu North'],
  'new haven': ['Enugu', 'Enugu East'],
  'trans ekulu': ['Enugu', 'Enugu East'],
  abakpa: ['Enugu', 'Enugu East'],
  emene: ['Enugu', 'Enugu East'],
  'independence layout': ['Enugu', 'Enugu East'],
  agbani: ['Enugu', 'Nkanu West'],
  nsukka: ['Enugu', 'Nsukka'],
  awka: ['Anambra', 'Awka South'],
  onitsha: ['Anambra', 'Onitsha North'],
  nnewi: ['Anambra', 'Nnewi North'],
  ekwulobia: ['Anambra', 'Aguata'],
  obosi: ['Anambra', 'Idemili North'],
  ogidi: ['Anambra', 'Idemili North'],
  nkpor: ['Anambra', 'Idemili North'],
  owerri: ['Imo', 'Owerri Municipal'],
  orlu: ['Imo', 'Orlu'],
  okigwe: ['Imo', 'Okigwe'],
  aba: ['Abia', 'Aba South'],
  umuahia: ['Abia', 'Umuahia North'],
  abakaliki: ['Ebonyi', 'Abakaliki'],
  afikpo: ['Ebonyi', 'Afikpo North'],
  // South South
  calabar: ['Cross River', 'Calabar Municipal'],
  ikom: ['Cross River', 'Ikom'],
  ogoja: ['Cross River', 'Ogoja'],
  obudu: ['Cross River', 'Obudu'],
  uyo: ['Akwa Ibom', 'Uyo'],
  eket: ['Akwa Ibom', 'Eket'],
  'ikot ekpene': ['Akwa Ibom', 'Ikot Ekpene'],
  oron: ['Akwa Ibom', 'Oron'],
  yenagoa: ['Bayelsa', 'Yenagoa'],
  amassoma: ['Bayelsa', 'Southern Ijaw'],
  // South West
  akure: ['Ondo', 'Akure South'],
  ondo: ['Ondo', 'Ondo West'],
  owo: ['Ondo', 'Owo'],
  okitipupa: ['Ondo', 'Okitipupa'],
  ikare: ['Ondo', 'Akoko North-East'],
  osogbo: ['Osun', 'Osogbo'],
  oshogbo: ['Osun', 'Osogbo'],
  'ile ife': ['Osun', 'Ife Central'],
  ife: ['Osun', 'Ife Central'],
  ilesa: ['Osun', 'Ilesa East'],
  ilesha: ['Osun', 'Ilesa East'],
  ede: ['Osun', 'Ede North'],
  iwo: ['Osun', 'Iwo'],
  'ado ekiti': ['Ekiti', 'Ado Ekiti'],
  ikere: ['Ekiti', 'Ikere'],
  ikole: ['Ekiti', 'Ikole'],
  // North Central
  ilorin: ['Kwara', 'Ilorin West'],
  offa: ['Kwara', 'Offa'],
  lokoja: ['Kogi', 'Lokoja'],
  okene: ['Kogi', 'Okene'],
  anyigba: ['Kogi', 'Dekina'],
  kabba: ['Kogi', 'Kabba/Bunu'],
  makurdi: ['Benue', 'Makurdi'],
  gboko: ['Benue', 'Gboko'],
  otukpo: ['Benue', 'Otukpo'],
  jos: ['Plateau', 'Jos North'],
  bukuru: ['Plateau', 'Jos South'],
  minna: ['Niger', 'Chanchaga'],
  bida: ['Niger', 'Bida'],
  suleja: ['Niger', 'Suleja'],
  kontagora: ['Niger', 'Kontagora'],
  lafia: ['Nasarawa', 'Lafia'],
  keffi: ['Nasarawa', 'Keffi'],
  mararaba: ['Nasarawa', 'Karu'],
  masaka: ['Nasarawa', 'Karu'],
  // North
  kano: ['Kano', 'Kano Municipal'],
  kaduna: ['Kaduna', 'Kaduna North'],
  barnawa: ['Kaduna', 'Kaduna South'],
  zaria: ['Kaduna', 'Zaria'],
  kafanchan: ['Kaduna', "Jema'a"],
  bauchi: ['Bauchi', 'Bauchi'],
  azare: ['Bauchi', 'Katagum'],
  maiduguri: ['Borno', 'Maiduguri'],
  biu: ['Borno', 'Biu'],
  sokoto: ['Sokoto', 'Sokoto North'],
  yola: ['Adamawa', 'Yola North'],
  jimeta: ['Adamawa', 'Yola North'],
  mubi: ['Adamawa', 'Mubi North'],
  gombe: ['Gombe', 'Gombe'],
  jalingo: ['Taraba', 'Jalingo'],
  wukari: ['Taraba', 'Wukari'],
  damaturu: ['Yobe', 'Damaturu'],
  potiskum: ['Yobe', 'Potiskum'],
  gusau: ['Zamfara', 'Gusau'],
  katsina: ['Katsina', 'Katsina'],
  funtua: ['Katsina', 'Funtua'],
  daura: ['Katsina', 'Daura'],
  'birnin kebbi': ['Kebbi', 'Birnin Kebbi'],
  dutse: ['Jigawa', 'Dutse'],
  hadejia: ['Jigawa', 'Hadejia'],
};

// One-tap area shortcuts for the busiest markets. An area can cover several LGAs.
export const POPULAR_STATES = ['Lagos', 'FCT', 'Edo', 'Delta', 'Rivers'];

export const POPULAR_AREAS = {
  Lagos: [
    { label: 'Ikeja', lgas: ['Ikeja'] },
    { label: 'Lekki / VI / Ajah', lgas: ['Eti Osa', 'Ibeju-Lekki'] },
    { label: 'Yaba', lgas: ['Lagos Mainland'] },
    { label: 'Surulere', lgas: ['Surulere'] },
    { label: 'Alaba / Ojo', lgas: ['Ojo'] },
    { label: 'Ikorodu', lgas: ['Ikorodu'] },
  ],
  FCT: [
    { label: 'Abuja City', lgas: ['Abuja Municipal Area Council'] },
    { label: 'Kubwa / Bwari', lgas: ['Bwari'] },
    { label: 'Gwagwalada', lgas: ['Gwagwalada'] },
  ],
  Edo: [
    { label: 'Benin City', lgas: ['Oredo', 'Egor', 'Ikpoba Okha'] },
    { label: 'Ekpoma', lgas: ['Esan West'] },
    { label: 'Uromi', lgas: ['Esan North-East'] },
    { label: 'Auchi', lgas: ['Etsako West'] },
  ],
  Delta: [
    { label: 'Abraka', lgas: ['Ethiope East'] },
    { label: 'Warri / Effurun', lgas: ['Warri South', 'Uvwie'] },
    { label: 'Asaba', lgas: ['Oshimili South'] },
    { label: 'Sapele', lgas: ['Sapele'] },
    { label: 'Agbor', lgas: ['Ika South'] },
  ],
  Rivers: [
    { label: 'Port Harcourt', lgas: ['Port Harcourt', 'Obio/Akpor'] },
    { label: 'Eleme', lgas: ['Eleme'] },
    { label: 'Oyigbo', lgas: ['Oyigbo'] },
  ],
};

const cleanKey = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/\bstate\b/g, ' ')
    .replace(/[^a-z0-9/' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Loose key for LGA matching: ignores punctuation, hyphens and slashes
const looseKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const STATE_BY_KEY = new Map();
const LGA_INDEX = new Map(); // state name -> Map(looseKey -> canonical LGA)
for (const state of NIGERIA_STATES) {
  STATE_BY_KEY.set(cleanKey(state.name), state);
  STATE_BY_KEY.set(cleanKey(state.label), state);
  const lgaMap = new Map();
  for (const lga of state.lgas) lgaMap.set(looseKey(lga), lga);
  LGA_INDEX.set(state.name, lgaMap);
}
for (const [alias, name] of Object.entries(STATE_NAME_ALIASES)) {
  const state = STATE_BY_KEY.get(cleanKey(name));
  if (state) STATE_BY_KEY.set(cleanKey(alias), state);
}

export const STATE_NAMES = NIGERIA_STATES.map((s) => s.name);

export const getState = (value) => {
  if (!value || typeof value !== 'string') return null;
  return STATE_BY_KEY.get(cleanKey(value)) || null;
};

// "lagos state" -> "Lagos", "abuja" -> "FCT". Returns null when unknown.
export const normalizeStateName = (value) => getState(value)?.name || null;

export const getLgasForState = (stateValue) => getState(stateValue)?.lgas || [];

// Returns the canonical LGA spelling inside a state, or null.
export const normalizeLgaName = (stateValue, lgaValue) => {
  const state = getState(stateValue);
  if (!state || !lgaValue || typeof lgaValue !== 'string') return null;
  return LGA_INDEX.get(state.name).get(looseKey(lgaValue)) || null;
};

const lookupArea = (value) => {
  const key = cleanKey(value).replace(/[/']/g, ' ').replace(/\s+/g, ' ').trim();
  if (!key) return null;
  const hit = Object.hasOwn(AREA_ALIASES, key) ? AREA_ALIASES[key] : null;
  if (hit) return { state: hit[0], lga: hit[1] };
  return null;
};

// Find [state, LGA] for one free-text place name (city, town, area or LGA)
export const resolvePlace = (value, preferredState = null) => {
  if (!value || typeof value !== 'string') return null;
  const preferred = getState(preferredState || '');

  // An LGA name inside the preferred state wins (e.g. "Surulere" in Oyo)
  if (preferred) {
    const lga = normalizeLgaName(preferred.name, value);
    if (lga) return { state: preferred.name, lga };
  }

  const alias = lookupArea(value);
  if (alias && (!preferred || alias.state === preferred.name)) return alias;

  // A unique LGA name anywhere in the country
  const loose = looseKey(value);
  if (loose) {
    const matches = [];
    for (const state of NIGERIA_STATES) {
      const lga = LGA_INDEX.get(state.name).get(loose);
      if (lga) matches.push({ state: state.name, lga });
    }
    if (preferred) {
      const inState = matches.find((m) => m.state === preferred.name);
      if (inState) return inState;
    } else if (matches.length === 1) {
      return matches[0];
    }
  }

  // A bare state name ("Kano State", "Abuja")
  const state = getState(value);
  if (state && (!preferred || preferred.name === state.name)) {
    return { state: state.name, lga: alias?.state === state.name ? alias.lga : null };
  }

  if (alias && !preferred) return alias;
  return null;
};

/**
 * Infer { state, lga } from what a listing already stores.
 * The city decides the state. A neighbourhood only refines the LGA when it sits in that same state,
 * so "Benin" + "Abraka" stays in Edo instead of jumping to Delta.
 */
export const inferStateLga = ({ city, neighborhood, state } = {}) => {
  const explicitState = normalizeStateName(state || '');
  const cityHit = resolvePlace(city || '', explicitState);
  const stateName = explicitState || cityHit?.state || null;
  if (!stateName) {
    const hoodOnly = resolvePlace(neighborhood || '');
    return hoodOnly ? { state: hoodOnly.state, lga: hoodOnly.lga || null } : { state: null, lga: null };
  }
  const hoodHit = neighborhood ? resolvePlace(neighborhood, stateName) : null;
  const lga =
    (hoodHit && hoodHit.state === stateName && hoodHit.lga) ||
    (cityHit && cityHit.state === stateName && cityHit.lga) ||
    null;
  return { state: stateName, lga };
};

export const getStateCoordinates = (stateValue) => getState(stateValue)?.coordinates || null;

// Popular areas for a state, used for one-tap filter chips
export const getPopularAreas = (stateValue) => {
  const state = getState(stateValue);
  return state ? POPULAR_AREAS[state.name] || [] : [];
};

// Parse an "lga" filter value: one LGA or a comma separated list (max 6), canonicalised inside the state.
export const parseLgaFilter = (stateValue, raw) => {
  if (!raw || typeof raw !== 'string') return [];
  const state = getState(stateValue);
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 6);
  const out = [];
  for (const part of parts) {
    if (state) {
      const lga = normalizeLgaName(state.name, part);
      if (lga && !out.includes(lga)) out.push(lga);
    } else {
      for (const s of NIGERIA_STATES) {
        const lga = LGA_INDEX.get(s.name).get(looseKey(part));
        if (lga && !out.includes(lga)) out.push(lga);
      }
    }
  }
  return out;
};

export const formatPlace = ({ city, neighborhood, state, lga } = {}) => {
  const parts = [];
  const push = (v) => {
    const t = String(v || '').trim();
    if (t && !parts.some((p) => p.toLowerCase() === t.toLowerCase())) parts.push(t);
  };
  push(neighborhood);
  push(city);
  if (lga) push(lga);
  if (state) push(state === 'FCT' ? 'FCT Abuja' : `${state} State`);
  return parts.join(', ');
};
