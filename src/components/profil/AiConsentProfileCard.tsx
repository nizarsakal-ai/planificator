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
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Votre société a donné son accord : vous n&apos;avez rien à accepter pour utiliser l&apos;IA. Vous pouvez néanmoins le refuser
            pour vous-même ci-dessous ; votre choix prime sur celui de la société.
          </p>
        )}
        <AiConsentControls consented={consented} />
      </CardContent>
    </Card>
  )
}
