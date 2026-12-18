// English is the complete source language. Afrikaans progressively covers navigation,
// common forms and primary headings; unlisted security/financial messages stay in source English.
const af={
 'Overview':'Oorsig','My funds':'My fondse','Documents':'Dokumente','Purchases':'Aankope',
 'Practice purchases':'Oefenaankope','Statements':'Rekeningstate','Messages':'Boodskappe',
 'Newsletter':'Nuusbrief','Alerts':'Kennisgewings','Profile & security':'Profiel en sekuriteit',
 'Review tickets':'Hersien kaartjies','Members':'Lede','Compliance review':'Nakomingsoorsig',
 'Requirements & reasons':'Vereistes en redes','Announcements':'Aankondigings',
 'Staff access':'Personeeltoegang','Email delivery':'E-posaflewering','Financial oversight':'Finansiële toesig',
 'Ledger reports':'Grootboekverslae','Practice commerce':'Oefenhandel','Audit activity':'Ouditaktiwiteit',
 'Operations':'Bedrywighede','Branding':'Handelsmerk','Back office overview':'Administrasie-oorsig',
 'Welcome back':'Welkom terug','Create your account':'Skep jou rekening','Sign in':'Meld aan','Sign out':'Meld af',
 'Email address':'E-posadres','Password':'Wagwoord','Full name':'Volle naam','Phone number':'Telefoonnommer',
 'Country':'Land','Personal information':'Persoonlike inligting','Active sessions':'Aktiewe sessies',
 'Email preferences':'E-posvoorkeure','Two-factor authentication':'Tweefaktorverifikasie',
 'Change password':'Verander wagwoord','Save profile':'Stoor profiel','Save email preferences':'Stoor e-posvoorkeure',
 'Locale preferences':'Streekvoorkeure','Regional format':'Streekformaat','Save locale':'Stoor streekformaat',
 'Passkeys':'Toegangsleutels','Passkey label':'Toegangsleutelnaam','Add passkey':'Voeg toegangsleutel by',
 'Current session':'Huidige sessie','Other session':'Ander sessie','Revoke':'Herroep',
 'Back office':'Administrasie','Workspace':'Werkruimte','Secure session':'Veilige sessie',
 'Member':'Lid','Administrator':'Administrateur','Mark all as read':'Merk alles as gelees',
 'Recent alerts':'Onlangse kennisgewings','Conversations':'Gesprekke','Start a conversation':'Begin ’n gesprek',
 'Subject':'Onderwerp','Message':'Boodskap','Send message':'Stuur boodskap','Reply':'Antwoord','Send reply':'Stuur antwoord',
 'Verify sign-in':'Verifieer aanmelding','Confirm password':'Bevestig wagwoord','Authenticator code':'Verifikasiekode',
 'Platform identity':'Platformidentiteit','Display name':'Vertoonnaam','Workspace label':'Werkruimte-etiket',
 'Default regional format':'Verstekstreekformaat','Save branding':'Stoor handelsmerk'
};
export function translate(locale,text){return locale==='af-ZA'&&Object.hasOwn(af,text)?af[text]:text;}
