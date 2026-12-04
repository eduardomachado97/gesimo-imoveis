import { Module } from '@nestjs/common';
import { HttpResilienteModule } from '../../common/http/http-resiliente.module';
import { RecibosLocadorController } from './controllers/recibos-locador.controller';
import { RecibosLocadorService } from './services/recibos-locador.service';
import { ImoveisModule } from '../imoveis/imoveis.module';
import { ContratosModule } from '../contratos/contratos.module';
import { DespesasModule } from '../despesas/despesas.module';
import { MemoriaCalculoModule } from '../memoria-calculo/memoria-calculo.module';
import { RecibosGrupoLocadorController } from './controllers/recibos-grupo-locador.controller';
import { RecibosGrupoLocadorService } from './services/recibos-grupo-locador.service';

//Recibo de Aluguel ENDEREÇADO AO LOCADOR (comprova o repasse líquido feito a ele). Ver
//RecibosLocatarioModule para o recibo endereçado ao locatário (comprova o pagamento dele) — os dois
//compartilham só o leiaute visual (recibos-comum/pdf), nunca o cálculo nem os dados exibidos.
//
//Reaproveita ImoveisService (posse/percentualParticipacao), ContratosService (contrato ativo + comissão)
//e DespesasService (despesa ALUGUEL/PAGA do mês) em vez de duplicar consultas ao Prisma.
//HttpResilienteModule é necessário para a ÚNICA chamada de rede deste módulo: buscar a data de repasse
//já registrada na API de Repasses (api-repasses, microsserviço próprio) — nome e documento de
//locador/locatário/administradora continuam vindo resolvidos do front, mesma decisão já tomada na
//Memória de Cálculo e no Informe de Rendimentos.
@Module({
    imports: [ImoveisModule, ContratosModule, DespesasModule, HttpResilienteModule, MemoriaCalculoModule],
    controllers: [RecibosLocadorController, RecibosGrupoLocadorController],
    providers: [RecibosLocadorService, RecibosGrupoLocadorService],
})
export class RecibosLocadorModule {}
