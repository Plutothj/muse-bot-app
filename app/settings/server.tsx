import { Redirect } from 'expo-router';

/** Legacy route: the server panel is the second tab of 系统与诊断. */
export default function ServerRedirect() {
  return (
    <Redirect href={{ pathname: '/settings/infra', params: { tab: 'server' } } as never} />
  );
}
