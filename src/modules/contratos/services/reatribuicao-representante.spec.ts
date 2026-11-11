import { BadRequestException } from '@nestjs/common';
import { reatribuirRepresentanteSeNecessario } from './reatribuicao-representante';

describe('reatribuirRepresentanteSeNecessario', () => {
  let prisma: any;

  beforeEach(() => {
    prisma = {
      contratolocacao: {
        findFirst: jest.fn(),
        update: jest.fn(),
      },
    };
  });

  it('não faz nada quando o imóvel não tem contrato ATIVO', async () => {
    prisma.contratolocacao.findFirst.mockResolvedValue(null);

    await reatribuirRepresentanteSeNecessario(prisma, 1, [], true);

    expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
  });

  it('não faz nada quando o representante atual continua entre os proprietários resultantes', async () => {
    prisma.contratolocacao.findFirst.mockResolvedValue({ id: BigInt(10), idLocador: BigInt(2) });

    await reatribuirRepresentanteSeNecessario(
      prisma,
      1,
      [
        { idLocador: BigInt(1), percentualParticipacao: 60 },
        { idLocador: BigInt(2), percentualParticipacao: 40 },
      ],
      true,
    );

    expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
  });

  it('reatribui pro proprietário de maior percentual quando o representante atual saiu', async () => {
    prisma.contratolocacao.findFirst.mockResolvedValue({ id: BigInt(10), idLocador: BigInt(2) });

    await reatribuirRepresentanteSeNecessario(
      prisma,
      1,
      [
        { idLocador: BigInt(1), percentualParticipacao: 60 },
        { idLocador: BigInt(3), percentualParticipacao: 40 },
      ],
      true,
    );

    expect(prisma.contratolocacao.update).toHaveBeenCalledWith({
      where: { id: BigInt(10) },
      data: { idLocador: BigInt(1) },
    });
  });

  it('desempata por menor idLocador quando o percentual é exatamente igual', async () => {
    prisma.contratolocacao.findFirst.mockResolvedValue({ id: BigInt(10), idLocador: BigInt(9) });

    await reatribuirRepresentanteSeNecessario(
      prisma,
      1,
      [
        { idLocador: BigInt(5), percentualParticipacao: 50 },
        { idLocador: BigInt(3), percentualParticipacao: 50 },
      ],
      true,
    );

    expect(prisma.contratolocacao.update).toHaveBeenCalledWith({
      where: { id: BigInt(10) },
      data: { idLocador: BigInt(3) },
    });
  });

  it('lança BadRequestException quando não sobra ninguém e bloquearSeVazio=true (posse/hard delete)', async () => {
    prisma.contratolocacao.findFirst.mockResolvedValue({ id: BigInt(10), idLocador: BigInt(2) });

    await expect(
      reatribuirRepresentanteSeNecessario(prisma, 1, [], true),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
  });

  it('NÃO lança quando não sobra ninguém mas bloquearSeVazio=false (soft delete/inativação)', async () => {
    prisma.contratolocacao.findFirst.mockResolvedValue({ id: BigInt(10), idLocador: BigInt(2) });

    await expect(
      reatribuirRepresentanteSeNecessario(prisma, 1, [], false),
    ).resolves.toBeUndefined();
    expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
  });
});
