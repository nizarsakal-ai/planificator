// Heures RH, lot 13 : mise en page du PDF d'un contrat ou d'un avenant signé (contenu figé à la demande de signature).
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer"
import { SIGNATURE_KIND_LABEL } from "@/lib/hr-hours/staff.core"
import { SIGN_METHOD_LABEL, maskEmail, methodOf } from "@/lib/hr-hours/contract-signature.core"
import type { SignedDocument } from "@/lib/hr-hours/staff.service"

const STAMP = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })

const S = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 10, paddingTop: 40, paddingHorizontal: 44, paddingBottom: 64, color: "#1e293b", lineHeight: 1.45 },
  company: { fontSize: 9, color: "#64748b", textTransform: "uppercase" },
  title: { fontSize: 16, fontFamily: "Helvetica-Bold", marginTop: 4, marginBottom: 4, lineHeight: 1.25 },
  kind: { fontSize: 10, color: "#475569", marginBottom: 14 },
  h2: { fontSize: 9, fontFamily: "Helvetica-Bold", color: "#475569", textTransform: "uppercase", marginTop: 14, marginBottom: 4 },
  para: { marginBottom: 6 },
  box: { marginTop: 18, padding: 12, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 4 },
  boxLine: { marginBottom: 3 },
  mono: { fontFamily: "Courier", fontSize: 8 },
  footer: { position: "absolute", bottom: 28, left: 44, right: 44, borderTopWidth: 1, borderTopColor: "#e2e8f0", paddingTop: 6, fontSize: 7, color: "#64748b" },
})

export function SignedPdf({ d }: { d: SignedDocument }) {
  const paragraphs = d.body.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0)
  return (
    <Document title={d.title} author={d.companyName}>
      <Page size="A4" style={S.page}>
        <Text style={S.company}>{d.companyName}</Text>
        <Text style={S.title}>{d.title}</Text>
        <Text style={S.kind}>{SIGNATURE_KIND_LABEL[d.kind]} · {d.employeeName}</Text>
        {/* Lot 27 : une attestation n'a pas de termes de contrat joints. */}
        {d.terms !== "" && <Text style={S.h2}>Termes du contrat</Text>}
        {d.terms !== "" && <Text style={S.para}>{d.terms}</Text>}
        {paragraphs.length > 0 && <Text style={S.h2}>Texte soumis à la signature</Text>}
        {paragraphs.map((p, i) => <Text key={i} style={S.para}>{p}</Text>)}
        <View style={S.box} wrap={false}>
          <Text style={[S.boxLine, { fontFamily: "Helvetica-Bold" }]}>{d.signMethod ? "Signature du salarié : " : "Signé électroniquement par "}{d.signerName}</Text>
          <Text style={S.boxLine}>Le {STAMP.format(d.respondedAt)} (heure de Paris), depuis son compte personnel.</Text>
          {d.signMethod && <Text style={S.boxLine}>Méthode : {SIGN_METHOD_LABEL[methodOf(d.signMethod)]}{d.signMethod === "EMAIL_OTP" && d.signerEmail ? ` (code envoyé à ${maskEmail(d.signerEmail)}${d.otpVerifiedAt ? `, vérifié le ${STAMP.format(d.otpVerifiedAt)}` : ""})` : ""}.</Text>}
          <Text style={S.boxLine}>Document envoyé à la signature le {STAMP.format(d.requestedAt)}.</Text>
          <Text style={S.boxLine}>Empreinte SHA-256 du contenu signé :</Text>
          <Text style={S.mono}>{d.contentHash}</Text>
        </View>
        {d.employerSignedAt && d.employerSignerName && (
          <View style={S.box} wrap={false}>
            <Text style={[S.boxLine, { fontFamily: "Helvetica-Bold" }]}>Signature de l&apos;employeur : {d.employerSignerName}, pour {d.companyName}</Text>
            <Text style={S.boxLine}>Le {STAMP.format(d.employerSignedAt)} (heure de Paris), depuis son compte d&apos;administrateur.</Text>
            <Text style={S.boxLine}>Même contenu signé, même empreinte SHA-256 :</Text>
            <Text style={S.mono}>{d.contentHash}</Text>
          </View>
        )}
        <Text style={S.footer} fixed>Signature électronique simple : le salarié connecté à son compte a {d.signMethod === "EMAIL_OTP" ? "saisi un code à usage unique reçu par e-mail, retapé son nom" : "retapé son nom"} et confirmé son accord{d.employerSignedAt ? " ; un administrateur a signé pour l'employeur" : ""}. Ce n&apos;est pas une signature qualifiée par un prestataire certifié. Référence {d.id}.</Text>
      </Page>
    </Document>
  )
}
