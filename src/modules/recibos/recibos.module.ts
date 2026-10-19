import { Module } from '@nestjs/common';
import { RecibosController } from './controllers/recibos.controller';
import { RecibosService } from './services/recibos.service';
import { ImoveisModule } from '../imoveis/imoveis.module';
import { ContratosModule } from '../contratos/contratos.module';
import { DespesasModule } from '../despesas/despesas.module';

//Reaproveita ImoveisService (posse/percentualParticipacao), ContratosService (contrato ativo + comissão)
//e DespesasService (despesa ALUGUEL/PAGA do mês) em vez de duplicar consultas ao Prisma — nenhuma
//chamada de rede a outro microsserviço é feita aqui: nome e documento de locador/locatário/
//administradora vêm resolvidos do front, mesma decisão já tomada na Memória de Cálculo e no Informe de
//Rendimentos.
@Module({
    imports: [ImoveisModule, ContratosModule, DespesasModule],
    controllers: [RecibosController],
    providers: [RecibosService],
})
export class RecibosModule {}
