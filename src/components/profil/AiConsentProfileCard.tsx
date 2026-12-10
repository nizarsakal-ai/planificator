import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AiConsentControls, AiConsentInfo } from "@/components/ai/AiConsentCard"

export function AiConsentProfileCard({ consented, companyAiEnabled, companyConsent }: { consented: boolean; companyAiEnabled: boolean; companyConsent: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Intelligence artificielle</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <AiConsentInfo />
        {!companyAiEnabled && (
          <p className="text-sm text-amber-700 dark:text-amber-300">Votre société a coupé les fonctions d&apos;intelligence artificielle : elles restent inaccessibles, même avec votre accord.</p>
        )}
        {companyAiEnabled && companyConsent && (
          <p className="text-sm text-emerald-700 dark:text-emerald-300">Votre société a donné son accord : vous n&apos;avez rien à accepter pour utiliser l&apos;IA.</p>
        )}
        {!companyConsent && <AiConsentControls consented={consented} />}
      </CardContent>
    </Card>
  )
}
