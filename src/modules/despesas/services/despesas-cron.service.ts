import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../database/prisma.service';

@Injectable()
export class DespesasCronService implements OnApplicationBootstrap {
    //Esse Logger é usado só pra conseguirmos ver as mensagens coloridas no terminal
    //e saber que o robô acordou sem precisar olhar o banco de dados
    private readonly logger = new Logger(DespesasCronService.name);

    //Aqui é onde eu vou injetar o prisma porque o robô vai precisar
    //ler os contratos e salvar as despesas no banco de dados
    constructor(private prisma: PrismaService) {}

    //O robô roda UMA vez por dia (de manhã) e também uma vez quando o serviço sobe. A varredura é
    //idempotente (só cria o aluguel do mês que ainda não existe), então rodar mais vezes não adiciona
    //nada — só gasta consulta. Antes rodava a cada 30 minutos, valor deixado da apresentação.
    //
    //Por que não só "dia 1 às 00:00"? O servidor do GesImo é um programa de desktop: pode estar
    //desligado nesse horário. Rodar todo dia e ao iniciar garante que o aluguel do mês seja lançado
    //assim que o servidor estiver no ar, mesmo que o dia 1 tenha passado com ele desligado.
    @Cron(CronExpression.EVERY_DAY_AT_6AM)
    async gerarAlugueisMensais() {
        this.logger.log('O robô acordou e vai gerar as despesas de aluguel do mês...');

        try{
            //Aqui é pra descobrir o dia e mês que estamos hoje
            const dataAtual = new Date();
            const primeiroDiaDoMes = new Date(dataAtual.getFullYear(), dataAtual.getMonth(), 1);
            const primeiroDiaDoProximoMes = new Date(dataAtual.getFullYear(), dataAtual.getMonth() + 1, 1);

            //O primeiro passo é pedir para o Prisma buscar na tabela de contratos somente os contratos
            //que estão valendo (status ATIVO) e que já começaram: um contrato ATIVO cuja data de início
            //é de um mês futuro ainda não deve nenhum aluguel.
            const contratosAtivos = await this.prisma.contratolocacao.findMany({
                where: {
                    status: 'ATIVO',
                    dataInicio: { lt: primeiroDiaDoProximoMes },
                }
            });

            //Se não tiver nenhum, o robô avisa e volta a dormir
            if (contratosAtivos.length === 0) {
                this.logger.log('Não há contratos ativos no momento');
                return;
            }

            //Achado real (prática confirmada com o usuário): o aluguel USADO neste mês só é pago no
            //mês SEGUINTE (dia 10) — vencimento e competência (mês a que a despesa se refere) deixam
            //de ser o mesmo mês. A despesa nasce com competência = mês atual (o que a descrição já diz)
            //e vencimento = dia 10 do mês seguinte; "new Date(ano, mes+1, 10)" já rola o ano sozinho
            //quando o mês atual é dezembro.
            const dataVencimento = new Date(dataAtual.getFullYear(), dataAtual.getMonth() + 1, 10);

            //Agora o robô vai percorrer os contratos ativos, um de cada vez
            for (const contrato of contratosAtivos){

                //TRAVA DE SEGURANÇA: antes de lançar, confere se já existe uma despesa de ALUGUEL deste
                //contrato com a competência do mês atual — lançada pelo robô OU à mão. Precisa ser por
                //competência, não por vencimento: o vencimento cai no mês seguinte. Despesas antigas,
                //de antes do campo competência existir, não têm competência (null) e valem pelo mês do
                //vencimento (mesma regra de mesDeCompetencia, em despesas/utils); sem esse ramo, um
                //aluguel já lançado assim passaria despercebido e o robô criaria outro em cima dele.
                const despesaExistente = await this.prisma.despesa.findFirst({
                    where: {
                        idContratoLocacao: contrato.id,
                        tipo: 'ALUGUEL',
                        OR: [
                            { competencia: primeiroDiaDoMes },
                            { competencia: null, dataVencimento: { gte: primeiroDiaDoMes, lt: primeiroDiaDoProximoMes } },
                        ],
                    }
                });

                //Se ele não achar a despesa, então, ele vai criar uma
                if (!despesaExistente) {
                    //Agora o Prisma vai criar a despesa no banco de dados
                    await this.prisma.despesa.create({
                        data: {
                            idContratoLocacao: contrato.id,
                            descricao: `Aluguel referente ao mês ${dataAtual.getMonth() + 1}/${dataAtual.getFullYear()}`,
                            valor: contrato.valorAluguel,
                            tipo: 'ALUGUEL',
                            status: 'EM_ABERTO',
                            dataVencimento,
                            competencia: primeiroDiaDoMes,
                        }
                    });

                    this.logger.log(`Fatura de aluguel gerada para o contrato ID: ${contrato.id}`);
                }
            }
             this.logger.log('Varredura realizada com sucesso!');
        } catch (error) {
            //Se o banco cair, o robô não vai travar a aplicação toda
            this.logger.error('Erro ao gerar despesas de aluguel:', error);
        }
    }

    //Varredura de recuperação ao subir o serviço (ver a nota em gerarAlugueisMensais). Não espera nem
    //trava a inicialização: o método já captura os próprios erros.
    onApplicationBootstrap() {
        void this.gerarAlugueisMensais();
    }
}
