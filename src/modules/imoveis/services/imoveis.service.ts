import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { CriarImovelDto } from '../dto/criar-imovel.dto';
import { AtualizarImovelDto } from '../dto/atualizar-imovel.dto';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { reatribuirRepresentanteSeNecessario } from '../../contratos/services/reatribuicao-representante';
import { formatarEnderecoDoImovel } from '../../../common/utils/formatar-endereco';

@Injectable()
export class ImoveisService {
    //Aqui é onde eu injeto o banco de dados
    constructor(private readonly prisma: PrismaService, private readonly httpService: HttpService) {}

    //O Prisma traz idLocador da tabela propriedadeimovel (e o id de contratolocacao) como BigInt,
    //o que quebra o JSON. Esse helper converte para string antes de devolver ao front-end.
    private formatarImovel(imovel: any) {
        const { inscricaoiptu, inscricaobombeiro, contratoimoveladicional, ...resto } = imovel;

        //O imóvel que está num contrato COMPARTILHADO como "adicional" não é o principal de nenhum
        //contrato: o contrato dele chega pelo vínculo e entra na mesma lista, marcado como compartilhado
        //(o valor é um só para todos os imóveis do contrato, não o aluguel deste imóvel sozinho).
        const contratosPeloVinculo = (contratoimoveladicional ?? []).map((vinculo: any) => ({
            ...vinculo.contratolocacao,
            compartilhado: true,
        }));
        const contratosComoPrincipal = (imovel.contratolocacao ?? []).map((contrato: any) => ({
            ...contrato,
            compartilhado: (contrato.contratoimoveladicional ?? []).length > 0,
        }));

        return {
            ...resto,
            ...(imovel.propriedadeimovel && {
                propriedadeimovel: imovel.propriedadeimovel.map((p: any) => ({
                    ...p,
                    idLocador: p.idLocador.toString(),
                })),
            }),
            ...(imovel.contratolocacao && {
                contratolocacao: [...contratosComoPrincipal, ...contratosPeloVinculo].map(({ contratoimoveladicional: _, ...c }: any) => ({
                    ...c,
                    id: c.id.toString(),
                })),
            }),
            // Achata a relação (linhas {id, numero}) pra um array simples de strings — é assim que
            // o front consome e devolve (ver criar/atualizar abaixo).
            ...(inscricaoiptu && {
                inscricoesIPTU: inscricaoiptu.map((i: any) => i.numero),
            }),
            ...(inscricaobombeiro && {
                inscricoesBombeiro: inscricaobombeiro.map((i: any) => i.numero),
            }),
        };
    }

    //Regras da posse partilhada: o mesmo locador não pode aparecer duas vezes no imóvel
    //e a soma dos percentuais não pode passar de 100%. Soma menor que 100% é permitida.
    private validarPartilha(proprietarios: { idLocador: number; percentualParticipacao: number }[]) {
        const ids = proprietarios.map((p) => String(p.idLocador));
        if (new Set(ids).size !== ids.length) {
            throw new BadRequestException('O mesmo locador não pode ser informado mais de uma vez no mesmo imóvel.');
        }

        //Trabalho em centésimos de ponto percentual para não sofrer com erro de ponto flutuante (Decimal(5,2) no banco)
        const somaCentesimos = proprietarios.reduce((soma, p) => soma + Math.round(p.percentualParticipacao * 100), 0);
        if (somaCentesimos > 10000) {
            throw new BadRequestException(
                `A soma dos percentuais de participação não pode exceder 100% (informado: ${(somaCentesimos / 100).toFixed(2)}%).`
            );
        }
    }

    async listarPorLocador(idLocador: number) {
        const imoveis = await this.prisma.imovel.findMany({
            where: { propriedadeimovel: { some: { idLocador: BigInt(idLocador) } } },
            include: { endereco: true, propriedadeimovel: true }
        });

        return imoveis.map((imovel) => this.formatarImovel(imovel));
    }

    async listarTodos(status?: string) {
        //Aqui eu faço uma busca de todos os imóveis, trazendo os dados do endereço e dos proprietários relacionados.
        //O valor do aluguel não mora na tabela "imovel" — quem dita o valor vigente é o contrato de
        //locação ATIVO (ver contratolocacao.valorAluguel), por isso ele é trazido junto aqui: sem
        //isso a coluna "Valor" da listagem não tem de onde vir. "take: 1" é só uma garantia a mais
        //(a regra de negócio já impede dois contratos ATIVOS simultâneos no mesmo imóvel); "select"
        //mantém a listagem enxuta, sem expor dados do contrato que essa tela não usa.
        //
        //"status" aqui não é um booleano ativo/inativo como em locador/locatário: o enum do imóvel
        //também carrega o estado comercial (DISPONIVEL/ALUGADO/VENDIDO), com INATIVO reaproveitado
        //como a exclusão lógica (ver remover()). Por isso o filtro padrão (sem "status" informado)
        //é "status != INATIVO" — mostra as 3 situações comerciais normalmente, só escondendo o que
        //foi excluído — e só um "status" explícito (ex. "INATIVO", usado pela tela de Imóveis
        //Inativados do ADMIN) restringe para exatamente aquele valor.
        const filtroStatus = status ? { status: status as any } : { status: { not: 'INATIVO' as any } };

        const imoveis = await this.prisma.imovel.findMany({
            where: filtroStatus,
            include: {
                endereco: true,
                propriedadeimovel: true,
                inscricaoiptu: true,
                inscricaobombeiro: true,
                contratolocacao: {
                    where: { status: 'ATIVO' },
                    select: { id: true, valorAluguel: true, contratoimoveladicional: { select: { idImovel: true } } },
                    take: 1,
                },
                //Contrato compartilhado em que este imóvel entra como "adicional" (ver formatarImovel)
                contratoimoveladicional: {
                    where: { contratolocacao: { status: 'ATIVO' } },
                    select: { contratolocacao: { select: { id: true, valorAluguel: true } } },
                    take: 1,
                },
            }
        });

        return imoveis.map((imovel) => this.formatarImovel(imovel));
    }

    async buscarPorId(id: number) {
        const imovel = await this.prisma.imovel.findUnique({
            where: {id},
            include: {endereco: true, propriedadeimovel: true, inscricaoiptu: true, inscricaobombeiro: true}
        });

        //Se o banco não char o ID, vai ser disparado um erro 404 padronizado
        if (!imovel) {
            throw new NotFoundException(`Imóvel com ID {id} não encontrado no catálogo.`);
        }

        return this.formatarImovel(imovel);
    }

    async buscarEnderecoPorCep(cep: string) {
        //Aqui eu faço uma remoção de caracteres que não são números,
        //caso o corretor envie o CEP com traços ou pontos
        const cepLimpo = cep.replace(/\D/g, '');

        if (cepLimpo.length !== 8){
            throw new BadRequestException('Cep inválido. O formato correto deve conter 8 dígitos numéricos.');
        }

        try {
            //O firstValueFrom é necessário para transformar a resposta do Axios
            //em uma Promise, já que o NestJS trabalha com Promises
            const resposta = await firstValueFrom(
                this.httpService.get(`https://viacep.com.br/ws/${cepLimpo}/json/`)
            );

            const dados = resposta.data;

            //O ViaCep não dá erro se o CEP não existir, ele apenas retorna
            //um objeto com a propriedade 'erro' como true. Então, aqui vou
            //tratar isso para que o front-end receba um erro 404 de verdade
            if (dados.erro){
                throw new NotFoundException('CEP não encontrado na base dos Correios.');
            }

            //Aqui vou mapear a resposta do ViaCep para o formato que o sistema espera,
            //que é o mesmo do DTO de endereço
            return {
                cep: dados.cep,
                logradouros: dados.logradouro,
                bairro: dados.bairro,
                cidade: dados.localidade,
                estado: dados.uf
            };
            } catch (erro) {
                //Se o erro já for nosso (NotFound ou BadRequest),
                //apenas repasso para o front-end
                if (erro instanceof NotFoundException || erro instanceof BadRequestException) {
                    throw erro;
                }

                //Se a API dos correios cair, aqui vou tratar o erro
                //e avisar o front-end que não foi possível buscar o CEP
                throw new BadRequestException('Serviço de busca de CEP temporariamente indisponível.');
            }
        }

    //A inscrição de IPTU é única no sistema inteiro (uma inscrição não pode estar em dois imóveis).
    //Checar antes de gravar permite dizer ONDE ela já está cadastrada, em vez de deixar o banco
    //recusar com um erro técnico. "idImovelAtual" exclui o próprio imóvel na edição (que reenvia a
    //lista completa, inclusive as inscrições que ele já tinha).
    private async validarInscricoesIptuLivres(numeros: string[] | undefined, idImovelAtual?: number) {
        if (!numeros || numeros.length === 0) return;

        const repetida = numeros.find((numero, indice) => numeros.indexOf(numero) !== indice);
        if (repetida) {
            throw new BadRequestException(`A inscrição de IPTU "${repetida}" foi informada mais de uma vez.`);
        }

        const existente = await this.prisma.inscricaoiptu.findFirst({
            where: {
                numero: { in: numeros },
                ...(idImovelAtual !== undefined && { idImovel: { not: idImovelAtual } }),
            },
            include: { imovel: { include: { endereco: true } } },
        });

        if (existente) {
            const enderecoDoImovel = formatarEnderecoDoImovel(existente.imovel.endereco);
            throw new ConflictException(
                `A inscrição de IPTU "${existente.numero}" já está cadastrada no imóvel #${existente.idImovel} (${enderecoDoImovel}).`,
            );
        }
    }

    async criar(dados: CriarImovelDto) {
        //Utilizo o recurso de 'Nested Writes' do Prisma para salvar o endereço, os proprietários
        //e o Imóvel na mesma transação. Assim, se um falhar, os outros sofrem rollback automático
        const { proprietarios, inscricoesIPTU, inscricoesBombeiro, ...dadosImovel } = dados;

        if (proprietarios) {
            this.validarPartilha(proprietarios);
        }

        await this.validarInscricoesIptuLivres(inscricoesIPTU);

        const imovelCriado = await this.prisma.imovel.create({
            data: {
                metragem: dadosImovel.metragem,
                classificacao: dadosImovel.classificacao,
                tipologia: dadosImovel.tipologia,
                status: dadosImovel.status,
                endereco: {
                    create: dadosImovel.endereco
                }, //O Prisma cria o endereço e já vincula o ID automaticamente
                //Se vieram proprietários, já cria os vínculos de posse partilhada junto
                ...(proprietarios && proprietarios.length > 0 && {
                    propriedadeimovel: {
                        create: proprietarios.map((p) => ({
                            idLocador: BigInt(p.idLocador),
                            percentualParticipacao: p.percentualParticipacao,
                        })),
                    },
                }),
                ...(inscricoesIPTU && inscricoesIPTU.length > 0 && {
                    inscricaoiptu: {
                        create: inscricoesIPTU.map((numero) => ({ numero })),
                    },
                }),
                ...(inscricoesBombeiro && inscricoesBombeiro.length > 0 && {
                    inscricaobombeiro: {
                        create: inscricoesBombeiro.map((numero) => ({ numero })),
                    },
                }),
            },

            include:{
                endereco: true,
                propriedadeimovel: true,
                inscricaoiptu: true,
                inscricaobombeiro: true,
            }, //Retorno o objeto completo montado para o front-end
        });

        return this.formatarImovel(imovelCriado);
    }

    async atualizar(id: number, dados: AtualizarImovelDto) {
        //Primeiro, garanto que o imóvel existe (se ele não existir, o buscarPorId já trava aqui)
        await this.buscarPorId(id);

        //Separo o bloco de endereço, a lista de proprietários e as listas de inscrições do resto dos
        //dados para o Prisma atualizar corretamente
        const { endereco, proprietarios, inscricoesIPTU, inscricoesBombeiro, ...dadosImovel } = dados;

        if (proprietarios) {
            this.validarPartilha(proprietarios);
        }

        await this.validarInscricoesIptuLivres(inscricoesIPTU, id);

        const imovelAtualizado = await this.prisma.$transaction(async (prisma) => {
            //Se o corretor reenviou a lista de proprietários, substituo o vínculo antigo pelo novo
            if (proprietarios) {
                await prisma.propriedadeimovel.deleteMany({ where: { idImovel: id } });

                if (proprietarios.length > 0) {
                    await prisma.propriedadeimovel.createMany({
                        data: proprietarios.map((p) => ({
                            idImovel: id,
                            idLocador: BigInt(p.idLocador),
                            percentualParticipacao: p.percentualParticipacao,
                        })),
                    });
                }

                // Achado real: um contrato ATIVO podia continuar apontando (idLocador) pra um locador
                // que acabou de deixar de ser proprietário aqui — nada revalidava isso depois da
                // criação do contrato. Lança BadRequestException (cancela a transação inteira, então
                // nem a posse nova é salva) se isso deixaria um contrato ativo sem ninguém pra
                // representá-lo; senão, reatribui pro proprietário de maior % automaticamente.
                await reatribuirRepresentanteSeNecessario(
                    prisma,
                    id,
                    proprietarios.map((p) => ({
                        idLocador: BigInt(p.idLocador),
                        percentualParticipacao: p.percentualParticipacao,
                    })),
                    true, // remover da posse: bloqueia se não sobrar ninguém pra representar um contrato ativo
                );
            }

            //Mesmo padrão dos proprietários acima: se a lista foi enviada, substitui tudo (apaga e
            //recria) — é o que permite tanto adicionar quanto excluir uma inscrição, já que o front
            //sempre manda a lista completa de novo depois de editar.
            if (inscricoesIPTU) {
                await prisma.inscricaoiptu.deleteMany({ where: { idImovel: id } });

                if (inscricoesIPTU.length > 0) {
                    await prisma.inscricaoiptu.createMany({
                        data: inscricoesIPTU.map((numero) => ({ idImovel: id, numero })),
                    });
                }
            }

            if (inscricoesBombeiro) {
                await prisma.inscricaobombeiro.deleteMany({ where: { idImovel: id } });

                if (inscricoesBombeiro.length > 0) {
                    await prisma.inscricaobombeiro.createMany({
                        data: inscricoesBombeiro.map((numero) => ({ idImovel: id, numero })),
                    });
                }
            }

            return await prisma.imovel.update({
                where: {id},
                data: {
                    ...dadosImovel,
                    //Se o corretor enviou dados de endereço na atualização, o sistema atualiza também
                    ...(endereco && {
                        endereco:{
                            update: endereco
                        }
                    })
                },
                include: { endereco: true, propriedadeimovel: true, inscricaoiptu: true, inscricaobombeiro: true }
            });
        });

        return this.formatarImovel(imovelAtualizado);
    }

    // Chamado por api-locador (service-to-service, ver gesimo-gateway/CLAUDE.md sobre essas chamadas
    // diretas entre microsserviços) antes de inativar (hard=false) ou excluir definitivamente
    // (hard=true) um locador — garante que nenhum contrato ATIVO fique sem representante por causa
    // de uma exclusão feita do lado de lá, onde microsservico-imoveis não é consultado. "hard=false"
    // (soft delete) só reatribui contratos ativos; a posse (propriedadeimovel) em si não muda, porque
    // o locador continua existindo (só inativo) e o histórico de quem era dono permanece visível.
    async removerPropriedadesDoLocador(idLocador: number, hard: boolean) {
        const idLocadorBigInt = BigInt(idLocador);

        const vinculos = await this.prisma.propriedadeimovel.findMany({
            where: { idLocador: idLocadorBigInt },
        });

        if (vinculos.length === 0) {
            return { imoveisAfetados: 0 };
        }

        const idsImoveisAfetados = [...new Set(vinculos.map((v) => v.idImovel))];

        return await this.prisma.$transaction(async (prisma) => {
            for (const idImovel of idsImoveisAfetados) {
                const vinculosDoImovel = await prisma.propriedadeimovel.findMany({ where: { idImovel } });
                const resultantes = vinculosDoImovel
                    .filter((v) => v.idLocador !== idLocadorBigInt)
                    .map((v) => ({ idLocador: v.idLocador, percentualParticipacao: v.percentualParticipacao }));

                // "hard" como bloquearSeVazio: só trava (e cancela a transação inteira, nenhum
                // imóvel chega a ser alterado) quando é exclusão definitiva — inativação (soft) não
                // bloqueia, só deixa de reatribuir quando não sobra ninguém (ver nota na função).
                await reatribuirRepresentanteSeNecessario(prisma, idImovel, resultantes, hard);
            }

            if (hard) {
                await prisma.propriedadeimovel.deleteMany({ where: { idLocador: idLocadorBigInt } });
            }

            return { imoveisAfetados: idsImoveisAfetados.length };
        });
    }

    async remover(id: number) {
        //Valido se existe antes de tentar apagar
        await this.buscarPorId(id);

        return await this.prisma.imovel.update({
            where: {id},
            data:{
                status: 'INATIVO' as any //O Prisma vai mapear o valor do enum correspondente
            },
            include: {
                endereco: true //Aqui vai retornar o objeto com o endereço para confirmação visual no front-end
            }
        });
    }

    // Reativação (ADMIN, ver controller): não há como saber qual era a situação comercial anterior
    // ao INATIVO (não é guardada em lugar nenhum), então reativa sempre como DISPONIVEL — o corretor
    // ajusta para ALUGADO/VENDIDO depois, pelo formulário de edição normal, se for o caso.
    async reativar(id: number) {
        await this.buscarPorId(id);

        return await this.prisma.imovel.update({
            where: { id },
            data: {
                status: 'DISPONIVEL' as any
            },
            include: {
                endereco: true
            }
        });
    }

    async removerDefinitivo(id: number) {
        // O buscarPorId já valida se existe e traz os dados (incluindo o idEndereco)
        const imovel = await this.buscarPorId(id);

        await this.prisma.$transaction(async (prisma) => {
            // 1. Apagamos o imóvel primeiro
            await prisma.imovel.delete({
                where: { id }
            });

            // 2. Agora apagamos o endereço que ficou "órfão"
            // Usamos prisma.endereco em vez do inventado "enderecoImovel"
            if (imovel.idEndereco) {
                await prisma.endereco.delete({
                    where: { id: imovel.idEndereco }
                });
            }
        });

        return { message: 'Imóvel e endereço removidos definitivamente com sucesso.' };
    }
}