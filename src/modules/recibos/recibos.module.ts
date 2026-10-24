import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { RecibosController } from './controllers/recibos.controller';
import { RecibosService } from './services/recibos.service';
import { ImoveisModule } from '../imoveis/imoveis.module';
import { ContratosModule } from '../contratos/contratos.module';
import { DespesasModule } from '../despesas/despesas.module';

//Reaproveita ImoveisService (posse/percentualParticipacao), ContratosService (contrato ativo + comissão)
//e DespesasService (despesa ALUGUEL/PAGA do mês) em vez de duplicar consultas ao Prisma. HttpModule é
//necessário para a ÚNICA chamada de rede deste módulo: buscar a data de repasse já registrada na API de
//Repasses (api-repasses, microsserviço próprio) — nome e documento de locador/locatário/administradora
//continuam vindo resolvidos do front, mesma decisão já tomada na Memória de Cálculo e no Informe de
//Rendimentos.
@Module({
    imports: [ImoveisModule, ContratosModule, DespesasModule, HttpModule],
    controllers: [RecibosController],
    providers: [RecibosService],
})
export class RecibosModule {}
