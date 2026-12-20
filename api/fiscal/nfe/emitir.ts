import {
  handleNfeEmitir,
  type VercelLikeRequest,
  type VercelLikeResponse,
} from '../../../src/server/fiscalServerless';

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  await handleNfeEmitir(req, res);
}
