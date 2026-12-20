import { Button, Card, Screen } from '../components';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';

interface NotFoundProps {
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
}

export default function NotFound({ theme, onToggleTheme, onNavigate }: NotFoundProps) {
  const { t } = useT();

  return (
    <Screen theme={theme} onToggleTheme={onToggleTheme}>
      <Card className="my-auto space-y-4 py-10 text-center">
        <p className="baari-big-number text-accent">404</p>
        <h1 className="text-xl font-bold text-text">{t('notFound.title')}</h1>
        <p className="text-base text-text-muted">{t('notFound.body')}</p>
        <div className="pt-2">
          <Button variant="primary" fullWidth onClick={() => onNavigate('/')}>
            {t('notFound.backHome')}
          </Button>
        </div>
      </Card>
    </Screen>
  );
}
