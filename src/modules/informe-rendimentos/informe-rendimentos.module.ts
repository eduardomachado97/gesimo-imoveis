import { Module } from '@nestjs/common';
import { InformeRendimentosController } from './controllers/informe-rendimentos.controller';
import { InformeRendimentosService } from './services/informe-rendimentos.service';
import { ImoveisModule } from '../imoveis/imoveis.module';
import { ContratosModule } from '../contratos/contratos.module';
import { DespesasModule } from '../despesas/despesas.module';
import { MemoriaCalculoModule } from '../memoria-calculo/memoria-calculo.module';
import { IrrfModule } from '../irrf/irrf.module';

//Reaproveita o MemoriaCalculoService (fonte de valores já calculados quando existe memória do mês) e o
//DespesasService (o fator decisivo: confirma se o aluguel de cada mês foi de fato pago, não só cobrado)
//em vez de duplicar consultas ao Prisma. IrrfModule é usado para calcular o IRRF nos meses confirmados
//por despesa paga que não têm Memória de Cálculo gerada — nenhuma chamada de rede a outro microsserviço
//é feita aqui: nome e documento de locador/locatário/administradora vêm resolvidos do front, mesma
//decisão da memória.
@Module({
    imports: [ImoveisModule, ContratosModule, DespesasModule, MemoriaCalculoModule, IrrfModule],
    controllers: [InformeRendimentosController],
    providers: [InformeRendimentosService],
})
export class InformeRendimentosModule {}
