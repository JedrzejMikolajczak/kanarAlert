import { Stack } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useAuth } from '../../src/features/auth';
import { colors } from '../../src/theme';

export default function AuthLayout() {
  const { isAuthenticated, cancelPendingAction, setAuthFlowActive } = useAuth();
  const isAuthenticatedRef = useRef(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;

  // Wyjście z przepływu logowania/rejestracji bez zalogowania kasuje oczekującą akcję
  // i oznacza przepływ jako nieaktywny (spóźniona odpowiedź nie wykona dodatkowego router.back()).
  // Przejście między /auth/login, /auth/register, /auth/terms i /auth/privacy nie odmontowuje tego layoutu.
  useEffect(() => {
    setAuthFlowActive(true);
    return () => {
      setAuthFlowActive(false);
      if (!isAuthenticatedRef.current) {
        cancelPendingAction();
      }
    };
  }, [cancelPendingAction, setAuthFlowActive]);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    />
  );
}
